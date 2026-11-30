import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

// The lib and processor files are classic scripts that publish themselves on
// globalThis — the same shape exporters.js already uses, and the only shape a
// classic MV3 service worker can importScripts.
for (const file of [
  'lib/events.js',
  'lib/bus.js',
  'lib/analysis.js',
  'processors/store.js',
  'processors/bodies.js',
  'processors/session.js'
]) {
  vm.runInThisContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), {
    filename: file
  });
}

const { TrawlBus, TrawlEvents, TrawlStore, TrawlBodies, TrawlSession } = globalThis;

test('a subscriber that throws cannot break the emitter or its peers', () => {
  const bus = TrawlBus.create();
  const seen = [];
  bus.subscribe(TrawlEvents.TYPES.STORE_CAPTURED, () => {
    throw new Error('boom');
  });
  bus.subscribe(TrawlEvents.TYPES.STORE_CAPTURED, (event) => seen.push(event.requestId));

  const result = bus.emit(TrawlEvents.make(TrawlEvents.TYPES.STORE_CAPTURED, {
    requestId: 'r1'
  }));

  assert.deepEqual(seen, ['r1']);
  assert.equal(result.delivered, 2);
  assert.equal(result.failed, 1);
  assert.equal(bus.failures()[0].message, 'boom');
});

test('a rejected async subscriber is recorded, not thrown', async () => {
  const bus = TrawlBus.create();
  const seen = [];
  bus.subscribe(TrawlEvents.TYPES.STORE_CAPTURED, async () => {
    throw new Error('late failure');
  });
  bus.subscribe(TrawlEvents.TYPES.STORE_CAPTURED, () => seen.push('ok'));

  bus.emit(TrawlEvents.make(TrawlEvents.TYPES.STORE_CAPTURED, { requestId: 'r1' }));
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(seen, ['ok']);
  assert.equal(bus.failures()[0].message, 'late failure');
});

test('a new consumer receives events without touching the emitter', () => {
  const bus = TrawlBus.create();
  const store = TrawlStore.create(bus);
  const exported = [];
  bus.subscribe(TrawlEvents.TYPES.BODY_CAPTURED, (event) => exported.push(event.requestId));

  bus.emit(TrawlEvents.make(TrawlEvents.TYPES.CAPTURE_STARTED, { tabId: 1 }));
  bus.emit(TrawlEvents.make(TrawlEvents.TYPES.NETWORK_REQUEST, {
    requestId: 'r1', url: 'https://a.test/x', method: 'GET', requestType: 'Fetch', headers: {}
  }));
  bus.emit(TrawlEvents.make(TrawlEvents.TYPES.BODY_CAPTURED, {
    requestId: 'r1', kind: 'response', body: 'hello'
  }));

  assert.deepEqual(exported, ['r1']);
  assert.equal(store.find('r1').responseBody, 'hello');
});

test('the store caps its list and advertises the eviction', () => {
  const bus = TrawlBus.create();
  const store = TrawlStore.create(bus, { maxRequests: 2 });
  const dropped = [];
  bus.subscribe(TrawlEvents.TYPES.STORE_DROPPED, (event) => dropped.push(event.requestId));

  bus.emit(TrawlEvents.make(TrawlEvents.TYPES.CAPTURE_STARTED, { tabId: 1 }));
  for (const id of ['r1', 'r2', 'r3']) {
    bus.emit(TrawlEvents.make(TrawlEvents.TYPES.NETWORK_REQUEST, {
      requestId: id, url: 'https://a.test/' + id, method: 'GET', requestType: 'XHR', headers: {}
    }));
  }

  assert.equal(store.count(), 2);
  assert.deepEqual(dropped, ['r1']);
  assert.deepEqual(store.summaries().map((item) => item.id), ['r3', 'r2']);
});

test('header events merge rather than replace', () => {
  const bus = TrawlBus.create();
  const store = TrawlStore.create(bus);

  bus.emit(TrawlEvents.make(TrawlEvents.TYPES.CAPTURE_STARTED, { tabId: 1 }));
  bus.emit(TrawlEvents.make(TrawlEvents.TYPES.NETWORK_REQUEST, {
    requestId: 'r1', url: 'https://a.test/', method: 'POST', requestType: 'Fetch',
    headers: { authorization: 'Bearer t' }
  }));
  bus.emit(TrawlEvents.make(TrawlEvents.TYPES.NETWORK_HEADERS, {
    requestId: 'r1', headers: { 'x-extra': 'from-browser' }
  }));

  const record = store.find('r1');
  assert.equal(record.headers.authorization, 'Bearer t');
  assert.equal(record.headers['x-extra'], 'from-browser');
  assert.equal(record.flags.signed, true);
});

test('a failed body read becomes a body.skipped event, not a crash', async () => {
  const bus = TrawlBus.create();
  const store = TrawlStore.create(bus);
  TrawlBodies.attach(bus, {
    source: () => ({ tabId: 1 }),
    sendCommand: async () => { throw new Error('debugger detached'); }
  });

  bus.emit(TrawlEvents.make(TrawlEvents.TYPES.CAPTURE_STARTED, { tabId: 1 }));
  bus.emit(TrawlEvents.make(TrawlEvents.TYPES.NETWORK_REQUEST, {
    requestId: 'r1', url: 'https://a.test/', method: 'GET', requestType: 'Fetch', headers: {}
  }));
  bus.emit(TrawlEvents.make(TrawlEvents.TYPES.NETWORK_FINISHED, { requestId: 'r1' }));
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(store.find('r1').bodyError, 'debugger detached');
});

test('session saves are persisted and advertised', async () => {
  const bus = TrawlBus.create();
  const written = new Map();
  const storage = {
    set: async (values) => { for (const [key, value] of Object.entries(values)) written.set(key, value); },
    get: async (key) => (written.has(key) ? { [key]: written.get(key) } : {}),
    remove: async (key) => { written.delete(key); }
  };
  const session = TrawlSession.create(bus, storage, 'trawl.session');
  const saved = [];
  bus.subscribe(TrawlEvents.TYPES.SESSION_SAVED, (event) => saved.push(event.savedAt));

  const record = await session.save({ request: { id: 'r1' } });

  assert.equal(record.version, 1);
  assert.equal(saved.length, 1);
  assert.equal((await session.load()).request.id, 'r1');
});

test('unknown event types are rejected at construction', () => {
  assert.throws(() => TrawlEvents.make('nonsense.happened', {}), /unknown Trawl event type/);
});

test('the worker loads every file it declares, and the manifest points at it', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.background.service_worker, 'background.js');

  const worker = readFileSync(new URL('../background.js', import.meta.url), 'utf8');
  const declared = [...worker.matchAll(/'(?:lib|processors)\/[^']+'/g)].map((match) =>
    match[0].slice(1, -1)
  );

  assert.ok(declared.length >= 6, 'expected the worker to import every processor');
  for (const path of declared) {
    assert.doesNotThrow(
      () => readFileSync(new URL('../' + path, import.meta.url)),
      'missing file: ' + path
    );
  }
});
