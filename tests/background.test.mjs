import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

function loadBackground(clock = Date) {
  const code = readFileSync(new URL('../background.js', import.meta.url), 'utf8');
  const debuggerListeners = [];
  const detachListeners = [];
  const messageListeners = [];
  const commands = [];
  const store = new Map();

  const chrome = {
    debugger: {
      attach: async () => {},
      detach: async () => {},
      sendCommand: async (target, method, params) => {
        commands.push({ method, params });
        if (method === 'Network.getResponseBody') return { body: '{"ok":true}', base64Encoded: false };
        if (method === 'Network.getRequestPostData') return { postData: params.fakePostData || '' };
        return {};
      },
      onEvent: { addListener(fn) { debuggerListeners.push(fn); } },
      onDetach: { addListener(fn) { detachListeners.push(fn); } }
    },
    runtime: { onMessage: { addListener(fn) { messageListeners.push(fn); } } },
    storage: {
      local: {
        set: async (values) => {
          for (const [key, value] of Object.entries(values)) store.set(key, value);
        },
        get: async (keys) => {
          const keyList = Array.isArray(keys) ? keys : [keys];
          const values = {};
          for (const key of keyList) if (store.has(key)) values[key] = store.get(key);
          return values;
        },
        remove: async (key) => { store.delete(key); }
      }
    },
    tabs: { query: async () => [{ id: 7, url: 'https://example.com/' }] }
  };

  const sandbox = {
    chrome,
    console,
    JSON,
    Object,
    Array,
    Map,
    Set,
    Date: clock,
    String,
    Number,
    Boolean,
    Math,
    Promise,
    URL,
    atob,
    setTimeout
  };
  vm.createContext(sandbox);
  // The worker loads its processors with importScripts; the sandbox evaluates
  // the same files into the same context so the wiring under test is the real one.
  sandbox.importScripts = (...paths) => {
    for (const path of paths) {
      vm.runInContext(
        readFileSync(new URL('../' + path, import.meta.url), 'utf8'),
        sandbox,
        { filename: path }
      );
    }
  };
  vm.runInContext(code, sandbox);

  const send = (message) => new Promise((resolve) => {
    const result = messageListeners[0](message, { tab: { id: 7 } }, resolve);
    if (result !== true) resolve(result);
  });
  const emit = (method, params) => {
    debuggerListeners[0]({ tabId: 7 }, method, params);
  };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  return { send, emit, tick, commands, detachListeners, sandbox, store };
}

test('CDP capture records requests, response bodies and security flags', async () => {
  const { send, emit, tick, commands } = loadBackground();

  const started = await send({ type: 'CAPTURE_START', tabId: 7 });
  assert.equal(started.active, true);
  assert.ok(commands.some((command) => command.method === 'Network.enable'));

  emit('Network.requestWillBeSent', {
    requestId: 'r1',
    type: 'Fetch',
    request: {
      url: 'https://api.example.com/v1/login',
      method: 'POST',
      headers: {
        authorization: 'Bearer token',
        cookie: 'session=abc; theme=dark',
        'x-sign': 'signature'
      },
      postData: '{"user":"demo"}'
    }
  });
  emit('Network.requestWillBeSent', {
    requestId: 'image1',
    type: 'Image',
    request: { url: 'https://example.com/logo.png', method: 'GET', headers: {} }
  });
  emit('Network.requestWillBeSentExtraInfo', {
    requestId: 'r1',
    headers: { 'x-extra': 'from-browser' }
  });
  emit('Network.responseReceived', {
    requestId: 'r1',
    response: { status: 201, statusText: 'Created', headers: { 'content-type': 'application/json' } }
  });
  emit('Network.responseReceivedExtraInfo', {
    requestId: 'r1',
    headers: { 'set-cookie': 'csrf=xyz' }
  });
  emit('Network.loadingFinished', { requestId: 'r1' });
  await tick();

  const state = await send({ type: 'GET_CAPTURE_STATE' });
  assert.equal(state.count, 1);
  assert.equal(state.latest.status, 201);

  const latest = await send({ type: 'GET_LATEST' });
  assert.equal(latest.method, 'POST');
  assert.equal(latest.postData, '{"user":"demo"}');
  assert.equal(latest.responseBody, '{"ok":true}');
  assert.equal(latest.headers['x-extra'], 'from-browser');
  assert.equal(latest.responseHeaders['set-cookie'], 'csrf=xyz');
  assert.equal(latest.flags.signed, true);
  assert.ok(latest.flags.signedHeaders.includes('authorization'));
  assert.equal(latest.flags.authCookie, true);
  assert.ok(latest.flags.authCookieNames.includes('session'));
  assert.ok(commands.some((command) => command.method === 'Network.getResponseBody'));

  const list = await send({ type: 'GET_REQUESTS' });
  assert.equal(list.requests.length, 1);
  assert.equal(list.requests[0].hasBody, true);

  const detail = await send({ type: 'GET_REQUEST', id: 'r1' });
  assert.equal(detail.request.id, 'r1');
});

test('sessions are stored locally and can be restored or cleared', async () => {
  const { send } = loadBackground();
  const session = {
    cookies: [{ name: 'session', value: 'abc', domain: '.example.com' }],
    request: { id: 'r1', url: 'https://api.example.com/orders', method: 'GET', headers: {} },
    data: { tables: [['a'], ['1']] },
    paths: ['tables[0][0]']
  };

  const saved = await send({ type: 'SAVE_SESSION', session });
  assert.equal(saved.ok, true);
  const loaded = await send({ type: 'LOAD_SESSION' });
  assert.equal(loaded.session.request.id, 'r1');
  assert.equal(loaded.session.paths[0], 'tables[0][0]');

  await send({ type: 'CLEAR_SESSION' });
  const empty = await send({ type: 'LOAD_SESSION' });
  assert.equal(empty.session, null);
});

test('stopping capture detaches the debugger and keeps captured data', async () => {
  const { send, emit, tick, detachListeners, sandbox } = loadBackground();
  await send({ type: 'CAPTURE_START', tabId: 7 });
  emit('Network.requestWillBeSent', {
    requestId: 'r2',
    type: 'XHR',
    request: { url: 'https://api.example.com/orders', method: 'GET', headers: {} }
  });
  await tick();

  const stopped = await send({ type: 'CAPTURE_STOP' });
  assert.equal(stopped.active, false);
  assert.equal(stopped.count, 1);
  assert.equal(sandbox.TrawlBackground.getSnapshot().tabId, null);

  detachListeners[0]({ tabId: 7 }, 'another_extension');
  assert.equal(sandbox.TrawlBackground.getSnapshot().active, false);
});

test('a saved session expires after 24 hours and cannot supply its own save time', async () => {
  let time = 10000;
  class Clock extends Date {
    static now() { return time; }
  }
  const { send } = loadBackground(Clock);
  const saved = await send({ type: 'SAVE_SESSION', session: { savedAt: 0, cookies: [] } });
  assert.equal(saved.session.savedAt, time);
  time += 24 * 60 * 60 * 1000 - 1;
  assert.ok((await send({ type: 'LOAD_SESSION' })).session);
  time += 1;
  assert.equal((await send({ type: 'LOAD_SESSION' })).session, null);
  time -= 1;
  assert.equal((await send({ type: 'LOAD_SESSION' })).session, null);
});
