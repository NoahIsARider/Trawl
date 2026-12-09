(function () {
  'use strict';

  const captureBtn = document.getElementById('captureBtn');
  const requestRow = document.getElementById('requestRow');
  const requestPicker = document.getElementById('requestPicker');
  const copyCookies = document.getElementById('copyCookies');
  const copyHeaders = document.getElementById('copyHeaders');
  const copyData = document.getElementById('copyData');
  const formatSelect = document.getElementById('formatSelect');
  const cookieCount = document.getElementById('cookieCount');
  const requestInfo = document.getElementById('requestInfo');
  const requestDot = document.getElementById('requestDot');
  const dataInfo = document.getElementById('dataInfo');
  const statusLine = document.getElementById('status');
  const saveSessionBtn = document.getElementById('saveSession');
  const restoreSessionBtn = document.getElementById('restoreSession');
  const downloadExportBtn = document.getElementById('downloadExport');
  const saveAsExportBtn = document.getElementById('saveAsExport');

  const includeCapturedValues = document.getElementById('includeCapturedValues');
  const exportPreview = document.getElementById('exportPreview');

  const FORMAT_KEY = 'trawl.format';
  const SOURCE_KEYS = ['jsonLd', 'nextData', 'nuxtData', 'tables', 'cards', 'meta'];

  let state = {
    cookies: [],
    request: null,
    data: null,
    paths: [],
    summaries: [],
    selectedId: null,
    capture: { active: false, count: 0 }
  };
  let statusTimer = null;

  function setStatus(text) {
    statusLine.textContent = text;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusLine.textContent = '';
    }, 2600);
  }

  function send(message) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (response) => {
        const error = chrome.runtime.lastError;
        resolve(error ? { error: error.message } : response || {});
      });
    });
  }

  function sendToTab(tabId, message) {
    return new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, message, (response) => {
        const error = chrome.runtime.lastError;
        resolve(error ? { error: error.message } : response || {});
      });
    });
  }

  function currentTab() {
    return new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        resolve(tabs && tabs[0] ? tabs[0] : null);
      });
    });
  }

  function shortPath(url) {
    try {
      return new URL(String(url || '')).pathname;
    } catch (_) {
      return String(url || '');
    }
  }

  function renderCookies() {
    cookieCount.textContent = state.cookies.length + ' items';
    const domains = [...new Set(state.cookies.map((cookie) => String(cookie.domain || '').replace(/^\./, '')))];
    cookieCount.title = domains.slice(0, 8).join(', ');
  }

  function renderRequest(request) {
    if (!request) {
      requestInfo.textContent = '—';
      requestInfo.title = '';
      requestDot.classList.remove('active');
      return;
    }
    const method = String(request.method || 'GET').toUpperCase();
    const path = shortPath(request.url);
    requestInfo.textContent = method + ' ' + (path.length > 26 ? '…' + path.slice(-25) : path);
    requestInfo.title = method + ' ' + (request.url || '');
    requestDot.classList.add('active');
  }

  function renderData() {
    if (!state.data) {
      dataInfo.textContent = '—';
      dataInfo.title = '';
      return;
    }
    const sources = SOURCE_KEYS.filter((key) => {
      const value = state.data[key];
      return Array.isArray(value) ? value.length > 0 : Boolean(value);
    }).length;
    dataInfo.textContent = sources + ' sources · ' + state.paths.length + ' paths';
    dataInfo.title = state.paths.slice(0, 12).join('\n');
  }

  function renderPicker() {
    requestPicker.textContent = '';
    if (!state.summaries.length) {
      const empty = document.createElement('div');
      empty.className = 'picker-empty';
      empty.textContent = 'No requests yet. Start capture, trigger an API call, then reopen Trawl.';
      requestPicker.appendChild(empty);
      return;
    }

    for (const item of state.summaries) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'request-item' + (item.id === state.selectedId ? ' selected' : '');
      button.title = item.url;

      const method = document.createElement('span');
      method.className = 'request-method';
      method.textContent = item.method || 'GET';

      const path = document.createElement('span');
      path.className = 'request-path';
      path.textContent = item.path || item.url;

      const status = document.createElement('span');
      status.className = 'request-status';
      status.textContent = item.error ? 'ERR' : String(item.status || '—');

      button.appendChild(method);
      button.appendChild(path);
      button.appendChild(status);

      if (item.flags && item.flags.signed) {
        const flag = document.createElement('span');
        flag.className = 'request-flag';
        flag.textContent = 'SIGNED';
        button.appendChild(flag);
      }

      button.addEventListener('click', (event) => {
        event.stopPropagation();
        selectRequest(item.id);
      });
      requestPicker.appendChild(button);
    }
  }

  function togglePicker(forceOpen) {
    const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : requestPicker.hidden;
    requestPicker.hidden = !shouldOpen;
    requestRow.setAttribute('aria-expanded', String(shouldOpen));
    if (shouldOpen) renderPicker();
  }

  async function selectRequest(id) {
    const response = await send({ type: 'GET_REQUEST', id });
    if (!response.request) {
      setStatus('Request unavailable');
      return;
    }
    state.request = response.request;
    state.selectedId = id;
    renderRequest(state.request);
    togglePicker(false);
    setStatus('Request selected');
  }

  async function readCookies(tab) {
    if (!tab || !tab.url) return;
    try {
      const cookies = await new Promise((resolve, reject) => {
        chrome.cookies.getAll({ url: tab.url }, (items) => {
          const error = chrome.runtime.lastError;
          if (error) reject(new Error(error.message));
          else resolve(items || []);
        });
      });
      state.cookies = cookies;
      renderCookies();
    } catch (_) {
      cookieCount.textContent = 'blocked';
    }
  }

  async function readData(tab) {
    if (!tab) return;
    let response = await sendToTab(tab.id, { type: 'GET_DATA' });
    if (!response.data) {
      await new Promise((resolve) => {
        chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }, () => {
          if (chrome.runtime.lastError) {
            resolve();
            return;
          }
          resolve();
        });
      });
      response = await sendToTab(tab.id, { type: 'GET_DATA' });
    }
    if (response.data) {
      state.data = response.data;
      state.paths = Array.isArray(response.data.paths) ? response.data.paths : [];
      renderData();
    } else {
      dataInfo.textContent = 'unavailable';
    }
  }

  async function refreshCapture() {
    const response = await send({ type: 'GET_CAPTURE_STATE' });
    state.capture = response;
    captureBtn.textContent = response.active ? 'STOP CAPTURE' : 'CAPTURE';
    if (!state.request && response.latest) renderRequest(response.latest);
  }

  async function refreshRequests() {
    const response = await send({ type: 'GET_REQUESTS' });
    state.summaries = response.requests || [];
    if (!requestPicker.hidden) renderPicker();
  }

  async function ensureRequest() {
    if (state.request) return state.request;
    const response = await send({ type: 'GET_LATEST' });
    if (response && response.url) {
      state.request = response;
      state.selectedId = response.id || null;
      renderRequest(response);
    }
    return state.request;
  }

  function bundle() {
    return {
      cookies: state.cookies,
      request: state.request,
      data: state.data,
      paths: state.paths
    };
  }

  function exportBundle() {
    const captured = bundle();
    return includeCapturedValues.checked ? captured : globalThis.TrawlExporters.safeTemplate(captured);
  }

  includeCapturedValues.addEventListener('change', () => {
    exportPreview.textContent = includeCapturedValues.checked
      ? 'Raw export may contain account credentials and private page data.'
      : 'Safe template omits captured URLs, headers, cookies, bodies and page data.';
  });

  function formatLabel() {
    const option = formatSelect.options[formatSelect.selectedIndex];
    return option ? option.text : formatSelect.value;
  }

  async function copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Copied ' + label);
      return;
    } catch (_) {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(area);
      setStatus(ok ? 'Copied ' + label : 'Copy blocked');
    }
  }

  async function downloadExport(saveAs) {
    if (!chrome.downloads) {
      setStatus('Downloads unavailable');
      return;
    }
    const format = formatSelect.value;
    const target = globalThis.TrawlExporters.exportTargetFor(format);
    if (target === 'request' || target === 'bundle') await ensureRequest();
    const output = globalThis.TrawlExporters.formatForPart(exportBundle(), format, target);
    if (!output) {
      setStatus('Nothing to export');
      return;
    }

    const objectUrl = URL.createObjectURL(new Blob([output], { type: 'text/plain;charset=utf-8' }));
    const filename = globalThis.TrawlExporters.exportFileName(format);
    const result = await new Promise((resolve) => {
      chrome.downloads.download(
        { url: objectUrl, filename, saveAs, conflictAction: 'uniquify' },
        (downloadId) => {
          const error = chrome.runtime.lastError;
          resolve(error ? { error: error.message } : { id: downloadId });
        }
      );
    });
    setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);

    if (result.error) {
      setStatus(saveAs ? 'Save dialog blocked' : 'Download blocked');
    } else {
      setStatus(saveAs ? 'Save dialog opened' : 'Download started: ' + filename);
    }
  }

  async function applySession(session) {
    state.cookies = session.cookies || [];
    state.request = session.request || null;
    state.data = session.data || null;
    state.paths = session.paths || [];
    state.selectedId = state.request && state.request.id ? state.request.id : null;
    renderCookies();
    renderRequest(state.request);
    renderData();
    await refreshRequests();
  }

  async function restoreFormat() {
    return new Promise((resolve) => {
      chrome.storage.local.get(FORMAT_KEY, (result) => {
        const value = result[FORMAT_KEY];
        if (value && [...formatSelect.options].some((option) => option.value === value)) {
          formatSelect.value = value;
        }
        resolve();
      });
    });
  }

  requestRow.addEventListener('click', () => togglePicker());
  requestRow.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      togglePicker();
    }
  });

  captureBtn.addEventListener('click', async () => {
    const tab = await currentTab();
    if (!tab || !tab.url) {
      setStatus('No active tab');
      return;
    }
    if (state.capture.active) {
      await send({ type: 'CAPTURE_STOP' });
      setStatus('Capture stopped');
    } else {
      const response = await send({ type: 'CAPTURE_START', tabId: tab.id });
      if (response.error) {
        setStatus('Capture blocked');
        return;
      }
      setStatus('Capture on - trigger an API request');
      await Promise.all([readCookies(tab), readData(tab)]);
    }
    await Promise.all([refreshCapture(), refreshRequests()]);
  });

  copyCookies.addEventListener('click', (event) => {
    event.stopPropagation();
    const output = globalThis.TrawlExporters.formatForPart(exportBundle(), formatSelect.value, 'cookies');
    copyText(output, 'cookies (' + formatLabel() + ')');
  });

  copyHeaders.addEventListener('click', async (event) => {
    event.stopPropagation();
    await ensureRequest();
    const output = globalThis.TrawlExporters.formatForPart(exportBundle(), formatSelect.value, 'request');
    copyText(output, 'request (' + formatLabel() + ')');
  });

  copyData.addEventListener('click', (event) => {
    event.stopPropagation();
    const output = globalThis.TrawlExporters.formatForPart(exportBundle(), formatSelect.value, 'data');
    copyText(output, 'data (' + formatLabel() + ')');
  });

  formatSelect.addEventListener('change', () => {
    chrome.storage.local.set({ [FORMAT_KEY]: formatSelect.value });
    setStatus('Format: ' + formatLabel());
  });

  downloadExportBtn.addEventListener('click', () => downloadExport(false));
  saveAsExportBtn.addEventListener('click', () => downloadExport(true));

  saveSessionBtn.addEventListener('click', async () => {
    const response = await send({
      type: 'SAVE_SESSION',
      session: Object.assign({}, bundle(), { url: state.request && state.request.url ? state.request.url : '' })
    });
    setStatus(response.ok ? 'Session saved locally' : 'Save failed');
  });

  document.getElementById('clearSavedSession').addEventListener('click', async () => {
    const response = await send({ type: 'CLEAR_SESSION' });
    setStatus(response.ok ? 'Saved session cleared' : 'Clear failed');
  });

  restoreSessionBtn.addEventListener('click', async () => {
    const response = await send({ type: 'LOAD_SESSION' });
    if (response.session) {
      await applySession(response.session);
      setStatus('Session restored');
    } else {
      setStatus('No saved session');
    }
  });

  async function init() {
    await restoreFormat();
    const tab = await currentTab();
    const response = await send({ type: 'LOAD_SESSION' });
    if (response.session) await applySession(response.session);
    await Promise.all([readCookies(tab), readData(tab), refreshCapture(), refreshRequests()]);
    renderData();
  }

  init().catch(() => setStatus('Initialization failed'));
})();
