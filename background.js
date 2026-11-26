(function () {
  'use strict';

  const MAX_REQUESTS = 80;
  const MAX_BODY_CHARS = 200000;
  const STORAGE_KEY = 'trawl.session';
  const SIGNED_HEADER_PATTERN = /^(authorization|proxy-authorization|x-sign|x-signature|x-signed|x-csrf-token|x-xsrf-token|x-api-key|x-auth-token|x-access-token|x-amz-security-token)/i;
  const LOGIN_COOKIE_PATTERN = /(session|token|auth|sid|uid|login|jwt|pass)/i;

  let active = false;
  let currentTabId = null;
  let requests = [];

  function analyzeRequest(request) {
    const entries = Object.entries((request && request.headers) || {}).map(([name, value]) => [
      String(name).toLowerCase(),
      Array.isArray(value) ? value.join(', ') : String(value == null ? '' : value)
    ]);
    const signedHeaders = entries
      .filter(([name]) => SIGNED_HEADER_PATTERN.test(name))
      .map(([name]) => name);
    const cookieEntry = entries.find(([name]) => name === 'cookie');
    const cookieNames = cookieEntry
      ? cookieEntry[1].split(';').map((part) => part.trim().split('=')[0]).filter(Boolean)
      : [];
    const authCookieNames = cookieNames.filter((name) => LOGIN_COOKIE_PATTERN.test(name));
    return {
      signed: signedHeaders.length > 0,
      signedHeaders,
      hasCookie: cookieNames.length > 0,
      authCookie: cookieNames.length > 0,
      authCookieNames
    };
  }

  function requestPath(url) {
    try {
      return new URL(String(url || '')).pathname;
    } catch (_) {
      return String(url || '');
    }
  }

  function summarize(request) {
    if (!request) return null;
    return {
      id: request.id,
      url: request.url,
      path: requestPath(request.url),
      method: request.method,
      status: request.status || null,
      timestamp: request.timestamp,
      error: request.error || null,
      hasBody: Boolean(request.responseBody),
      flags: request.flags
    };
  }

  function findRequest(requestId) {
    return requests.find((request) => request.id === requestId);
  }

  function trimBody(body) {
    const text = String(body || '');
    if (text.length <= MAX_BODY_CHARS) return { body: text, truncated: false };
    return { body: text.slice(0, MAX_BODY_CHARS) + '\n[truncated by Trawl]', truncated: true };
  }

  async function readBody(source, requestId, item) {
    try {
      const result = await chrome.debugger.sendCommand(source, 'Network.getResponseBody', { requestId });
      let body = String(result && result.body ? result.body : '');
      if (result && result.base64Encoded && typeof atob === 'function') {
        try {
          body = atob(body);
        } catch (_) {
          item.bodyError = 'Binary body omitted';
          return;
        }
      }
      const limited = trimBody(body);
      item.responseBody = limited.body;
      item.bodyTruncated = limited.truncated;
    } catch (error) {
      item.bodyError = String(error && error.message ? error.message : error);
    }
  }

  async function handleEvent(source, method, params) {
    if (!active || !params || source.tabId !== currentTabId) return;

    if (method === 'Network.requestWillBeSent') {
      const request = params.request || {};
      const type = params.type;
      if (type !== 'XHR' && type !== 'Fetch') return;
      const item = {
        id: params.requestId,
        url: String(request.url || ''),
        method: String(request.method || 'GET').toUpperCase(),
        type,
        headers: Object.assign({}, request.headers || {}),
        postData: typeof request.postData === 'string' ? request.postData : '',
        status: null,
        statusText: '',
        responseHeaders: {},
        responseBody: '',
        timestamp: Date.now(),
        error: null
      };
      item.flags = analyzeRequest(item);
      requests.unshift(item);
      if (requests.length > MAX_REQUESTS) requests.length = MAX_REQUESTS;

      if (request.hasPostData && !item.postData) {
        try {
          const result = await chrome.debugger.sendCommand(source, 'Network.getRequestPostData', {
            requestId: params.requestId
          });
          item.postData = String(result && result.postData ? result.postData : '');
        } catch (_) {
          item.postData = '';
        }
      }
      return;
    }

    const item = findRequest(params.requestId);
    if (!item) return;

    if (method === 'Network.requestWillBeSentExtraInfo') {
      item.headers = Object.assign({}, item.headers, params.headers || {});
      item.flags = analyzeRequest(item);
      return;
    }

    if (method === 'Network.responseReceived') {
      const response = params.response || {};
      item.status = response.status || null;
      item.statusText = String(response.statusText || '');
      item.mimeType = String(response.mimeType || '');
      item.responseHeaders = Object.assign({}, response.headers || {});
      return;
    }

    if (method === 'Network.responseReceivedExtraInfo') {
      item.responseHeaders = Object.assign({}, item.responseHeaders, params.headers || {});
      return;
    }

    if (method === 'Network.loadingFinished') {
      await readBody(source, params.requestId, item);
      return;
    }

    if (method === 'Network.loadingFailed') {
      item.error = String(params.errorText || 'Request failed');
    }
  }

  async function detachTab(tabIdToDetach) {
    try {
      await chrome.debugger.detach({ tabId: tabIdToDetach });
    } catch (_) {
      // The tab may already be closed or detached by another tool.
    }
  }

  async function startCapture(tabIdToCapture) {
    if (!tabIdToCapture) throw new Error('No active tab');
    if (currentTabId !== null && currentTabId !== tabIdToCapture) {
      await detachTab(currentTabId);
    }
    if (currentTabId !== tabIdToCapture) {
      await chrome.debugger.attach({ tabId: tabIdToCapture }, '1.3');
      await chrome.debugger.sendCommand({ tabId: tabIdToCapture }, 'Network.enable');
      currentTabId = tabIdToCapture;
    }
    active = true;
    requests = [];
    return { active: true, tabId: currentTabId, count: 0 };
  }

  async function stopCapture() {
    if (currentTabId !== null) await detachTab(currentTabId);
    active = false;
    currentTabId = null;
    return { active: false, count: requests.length };
  }

  async function handleMessage(message, sender) {
    const type = message && message.type;

    if (type === 'CAPTURE_START') {
      let tabIdToCapture = message.tabId;
      if (!tabIdToCapture && sender && sender.tab) tabIdToCapture = sender.tab.id;
      if (!tabIdToCapture && chrome.tabs && chrome.tabs.query) {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        tabIdToCapture = tabs && tabs[0] ? tabs[0].id : null;
      }
      return startCapture(tabIdToCapture);
    }

    if (type === 'CAPTURE_STOP') return stopCapture();

    if (type === 'GET_CAPTURE_STATE') {
      return {
        active,
        tabId: currentTabId,
        count: requests.length,
        latest: summarize(requests[0])
      };
    }

    if (type === 'GET_REQUESTS') {
      return { requests: requests.map(summarize) };
    }

    if (type === 'GET_REQUEST') {
      return { request: findRequest(message.id) || null };
    }

    if (type === 'GET_LATEST') {
      return requests[0] || null;
    }

    if (type === 'SAVE_SESSION') {
      const session = Object.assign(
        { version: 1, savedAt: Date.now() },
        message.session || {}
      );
      await chrome.storage.local.set({ [STORAGE_KEY]: session });
      return { ok: true, session };
    }

    if (type === 'LOAD_SESSION') {
      const result = await chrome.storage.local.get(STORAGE_KEY);
      return { session: result[STORAGE_KEY] || null };
    }

    if (type === 'CLEAR_SESSION') {
      await chrome.storage.local.remove(STORAGE_KEY);
      return { ok: true };
    }

    return { ok: false, error: 'Unknown message type' };
  }

  chrome.debugger.onEvent.addListener((source, method, params) => {
    Promise.resolve(handleEvent(source, method, params)).catch(() => {});
  });

  chrome.debugger.onDetach.addListener((source) => {
    if (source.tabId === currentTabId) {
      active = false;
      currentTabId = null;
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    Promise.resolve(handleMessage(message, sender))
      .then(sendResponse)
      .catch((error) => sendResponse({ error: String(error && error.message ? error.message : error) }));
    return true;
  });

  globalThis.TrawlBackground = {
    analyzeRequest,
    summarize,
    getSnapshot: () => ({ active, tabId: currentTabId, requests })
  };
})();
