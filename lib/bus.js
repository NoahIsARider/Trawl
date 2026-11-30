/**
 * In-process event bus.
 *
 * Three properties, each of which the old switch statement could not give us:
 *
 *   1. The emitter never knows who listens. Handlers subscribe by type.
 *   2. A failing handler cannot break the others or the emitter. Errors are
 *      collected and returned, never thrown at the caller.
 *   3. Async handlers are started, not awaited. A slow body fetch must not
 *      stall the CDP event stream.
 *
 * No broker, no persistence: this lives inside one service worker. The
 * durable side of Trawl is the session store, and that subscribes like any
 * other consumer.
 */
(function (global) {
  'use strict';

  const HISTORY_LIMIT = 60;

  function createBus(options) {
    const limit = (options && options.historyLimit) || HISTORY_LIMIT;
    const subscribers = new Map();
    const history = [];
    const failures = [];

    function subscribe(type, handler) {
      if (typeof handler !== 'function') throw new Error('handler must be a function');
      if (!subscribers.has(type)) subscribers.set(type, new Set());
      subscribers.get(type).add(handler);
      return function unsubscribe() {
        const handlers = subscribers.get(type);
        if (!handlers) return;
        handlers.delete(handler);
        if (!handlers.size) subscribers.delete(type);
      };
    }

    function handlersFor(type) {
      const exact = subscribers.has(type) ? Array.from(subscribers.get(type)) : [];
      const wildcard = subscribers.has('*') ? Array.from(subscribers.get('*')) : [];
      return exact.concat(wildcard);
    }

    function emit(event) {
      if (!event || !event.type) throw new Error('event needs a type');
      history.push(event);
      if (history.length > limit) history.shift();

      const handlers = handlersFor(event.type);
      let failed = 0;
      for (const handler of handlers) {
        try {
          const result = handler(event);
          if (result && typeof result.catch === 'function') {
            result.catch(function report(error) {
              recordFailure(event, error);
            });
          }
        } catch (error) {
          failed += 1;
          recordFailure(event, error);
        }
      }
      return { delivered: handlers.length, failed: failed };
    }

    function recordFailure(event, error) {
      failures.push({
        type: event.type,
        message: String(error && error.message ? error.message : error)
      });
      if (failures.length > limit) failures.shift();
    }

    return {
      subscribe: subscribe,
      emit: emit,
      listenerCount: (type) => (subscribers.has(type) ? subscribers.get(type).size : 0),
      history: () => history.slice(),
      failures: () => failures.slice(),
      clear: () => {
        subscribers.clear();
        history.length = 0;
        failures.length = 0;
      }
    };
  }

  global.TrawlBus = { create: createBus };
})(typeof globalThis !== 'undefined' ? globalThis : this);
