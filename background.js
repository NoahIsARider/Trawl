/**
 * Trawl service worker — the adapter, and nothing else.
 *
 * Before this file held the capture logic itself: one switch statement that
 * filtered CDP events, built the records, fetched the bodies and wrote the
 * session. Now it only translates. CDP and runtime messages become events on
 * an in-process bus, and the processors decide what to do with them.
 *
 *   CDP ─┐
 *        ├─▶ translate() ─▶ bus.emit(capture.* / network.*) ─▶ store, bodies
 *   popup┘                                                        │
 *                                       bus.emit(store.* / body.* / session.*)
 *
 * See lib/events.js for the two event families and why every processing event
 * is advertised even when nothing subscribes.
 */
(function (global) {
  'use strict';

  if (typeof global.importScripts === 'function') {
    global.importScripts(
      'lib/events.js',
      'lib/bus.js',
      'lib/analysis.js',
      'processors/store.js',
      'processors/bodies.js',
      'processors/session.js'
    );
  }

  const events = global.TrawlEvents;
  const analysis = global.TrawlAnalysis;
  const STORAGE_KEY = 'trawl.session';

  const bus = global.TrawlBus.create();
  const store = global.TrawlStore.create(bus);
  const session = global.TrawlSession.create(bus, chrome.storage.local, STORAGE_KEY);

  let active = false;
  let currentTabId = null;

  global.TrawlBodies.attach(bus, {
    source: () => ({ tabId: currentTabId }),
    sendCommand: (target, method, params) =>
      chrome.debugger.sendCommand(target, method, params)
  });

  // ─── CDP → events ────────────────────────────────────────────

  function translate(source, method, params) {
    if (!active || !params || source.tabId !== currentTabId) return null;

    if (method === 'Network.requestWillBeSent') {
      const request = params.request || {};
      const type = params.type;
      if (type !== 'XHR' && type !== 'Fetch') return null;
      return events.make(events.TYPES.NETWORK_REQUEST, {
        requestId: params.requestId,
        url: String(request.url || ''),
        method: String(request.method || 'GET').toUpperCase(),
        requestType: type,
        headers: Object.assign({}, request.headers || {}),
        postData: typeof request.postData === 'string' ? request.postData : '',
        hasPostData: Boolean(request.hasPostData),
        timestamp: Date.now()
      });
    }

    if (method === 'Network.requestWillBeSentExtraInfo') {
      return events.make(events.TYPES.NETWORK_HEADERS, {
        requestId: params.requestId,
        headers: Object.assign({}, params.headers || {})
      });
    }

    if (method === 'Network.responseReceived') {
      const response = params.response || {};
      return events.make(events.TYPES.NETWORK_RESPONSE, {
        requestId: params.requestId,
        status: response.status || null,
        statusText: String(response.statusText || ''),
        mimeType: String(response.mimeType || ''),
        headers: Object.assign({}, response.headers || {})
      });
    }

    if (method === 'Network.responseReceivedExtraInfo') {
      return events.make(events.TYPES.NETWORK_RESPONSE_HEADERS, {
        requestId: params.requestId,
        headers: Object.assign({}, params.headers || {})
      });
    }

    if (method === 'Network.loadingFinished') {
      if (!store.find(params.requestId)) return null;
      return events.make(events.TYPES.NETWORK_FINISHED, { requestId: params.requestId });
    }

    if (method === 'Network.loadingFailed') {
      return events.make(events.TYPES.NETWORK_FAILED, {
        requestId: params.requestId,
        error: String(params.errorText || 'Request failed')
      });
    }

    return null;
  }

  // ─── Capture lifecycle ───────────────────────────────────────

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
    bus.emit(events.make(events.TYPES.CAPTURE_STARTED, { tabId: currentTabId }));
    return { active: true, tabId: currentTabId, count: store.count() };
  }

  async function stopCapture() {
    if (currentTabId !== null) await detachTab(currentTabId);
    active = false;
    currentTabId = null;
    bus.emit(events.make(events.TYPES.CAPTURE_STOPPED, { count: store.count() }));
    return { active: false, count: store.count() };
  }

  // ─── Messages (commands) ─────────────────────────────────────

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
        active: active,
        tabId: currentTabId,
        count: store.count(),
        latest: analysis.summarize(store.latest())
      };
    }

    if (type === 'GET_REQUESTS') return { requests: store.summaries() };

    if (type === 'GET_REQUEST') return { request: store.find(message.id) || null };

    if (type === 'GET_LATEST') return store.latest() || null;

    if (type === 'SAVE_SESSION') {
      const saved = await session.save(message.session);
      return { ok: true, session: saved };
    }

    if (type === 'LOAD_SESSION') return { session: await session.load() };

    if (type === 'CLEAR_SESSION') {
      await session.clear();
      return { ok: true };
    }

    return { ok: false, error: 'Unknown message type' };
  }

  // ─── Listener registration ───────────────────────────────────

  chrome.debugger.onEvent.addListener((source, method, params) => {
    try {
      const event = translate(source, method, params);
      if (event) bus.emit(event);
    } catch (error) {
      // A malformed CDP payload must not take the listener down.
      bus.emit(events.make(events.TYPES.NETWORK_FAILED, {
        requestId: params && params.requestId,
        error: String(error && error.message ? error.message : error)
      }));
    }
  });

  chrome.debugger.onDetach.addListener((source) => {
    if (source.tabId === currentTabId) {
      active = false;
      currentTabId = null;
      bus.emit(events.make(events.TYPES.CAPTURE_STOPPED, { count: store.count() }));
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    Promise.resolve(handleMessage(message, sender))
      .then(sendResponse)
      .catch((error) => sendResponse({ error: String(error && error.message ? error.message : error) }));
    return true;
  });

  global.TrawlBackground = {
    analyzeRequest: analysis.analyzeRequest,
    summarize: analysis.summarize,
    getSnapshot: () => ({ active: active, tabId: currentTabId, requests: store.all() }),
    bus: bus,
    store: store
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
