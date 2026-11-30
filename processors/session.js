/**
 * The session processor — the durable side of Trawl.
 *
 * A saved session goes to chrome.storage.local so it survives a popup close
 * and a worker restart. Every write advertises session.saved, which is the
 * hook a future "sync sessions to disk" or "session history" consumer needs.
 */
(function (global) {
  'use strict';

  function createSession(bus, storage, key) {
    const events = global.TrawlEvents;

    async function save(payload) {
      const session = Object.assign(
        { version: 1, savedAt: Date.now() },
        payload || {}
      );
      await storage.set({ [key]: session });
      bus.emit(events.make(events.TYPES.SESSION_SAVED, { savedAt: session.savedAt }));
      return session;
    }

    async function load() {
      const result = await storage.get(key);
      return result[key] || null;
    }

    async function clear() {
      await storage.remove(key);
      bus.emit(events.make(events.TYPES.SESSION_CLEARED, {}));
    }

    return { save: save, load: load, clear: clear, key: key };
  }

  global.TrawlSession = { create: createSession };
})(typeof globalThis !== 'undefined' ? globalThis : this);
