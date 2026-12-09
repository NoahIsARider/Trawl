/**
 * The session processor — the durable side of Trawl.
 *
 * A saved session goes to chrome.storage.local so it survives a popup close
 * and a worker restart. Every write advertises session.saved, which is the
 * hook a future "sync sessions to disk" or "session history" consumer needs.
 */
(function (global) {
  'use strict';

  const SESSION_MAX_AGE = 24 * 60 * 60 * 1000;

  function createSession(bus, storage, key, now = Date.now) {
    const events = global.TrawlEvents;
    let pending = Promise.resolve();

    function serialize(operation) {
      const next = pending.then(operation);
      pending = next.catch(() => {});
      return next;
    }

    async function save(payload) {
      const session = Object.assign(
        {},
        payload || {},
        { version: 1, savedAt: now() }
      );
      await storage.set({ [key]: session });
      bus.emit(events.make(events.TYPES.SESSION_SAVED, { savedAt: session.savedAt }));
      return session;
    }

    async function load() {
      const result = await storage.get(key);
      const session = result[key];
      if (!session) return null;
      if (!Number.isFinite(session.savedAt) || now() - session.savedAt >= SESSION_MAX_AGE) {
        await clear();
        return null;
      }
      return session;
    }

    async function clear() {
      await storage.remove(key);
      bus.emit(events.make(events.TYPES.SESSION_CLEARED, {}));
    }

    return {
      save: (payload) => serialize(() => save(payload)),
      load: () => serialize(load),
      clear: () => serialize(clear),
      key
    };
  }

  global.TrawlSession = { create: createSession };
})(typeof globalThis !== 'undefined' ? globalThis : this);
