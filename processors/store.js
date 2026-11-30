/**
 * The store processor — the only writer of the captured-request list.
 *
 * It subscribes to what happened in the browser and to what other processors
 * did (a captured body arrives as an event like everything else), so adding a
 * new source of data means emitting an event, not editing this file twice.
 * After every mutation it advertises what changed.
 */
(function (global) {
  'use strict';

  function createStore(bus, options) {
    const events = global.TrawlEvents;
    const analysis = global.TrawlAnalysis;
    const maxRequests = (options && options.maxRequests) || 80;
    let requests = [];

    function find(requestId) {
      return requests.find((request) => request.id === requestId);
    }

    function capture(payload) {
      const record = {
        id: payload.requestId,
        url: String(payload.url || ''),
        method: String(payload.method || 'GET').toUpperCase(),
        type: payload.requestType,
        headers: Object.assign({}, payload.headers || {}),
        postData: typeof payload.postData === 'string' ? payload.postData : '',
        status: null,
        statusText: '',
        responseHeaders: {},
        responseBody: '',
        timestamp: payload.timestamp || Date.now(),
        error: null
      };
      record.flags = analysis.analyzeRequest(record);
      requests.unshift(record);
      if (requests.length > maxRequests) {
        const dropped = requests.pop();
        bus.emit(events.make(events.TYPES.STORE_DROPPED, { requestId: dropped.id }));
      }
      bus.emit(events.make(events.TYPES.STORE_CAPTURED, {
        requestId: record.id,
        url: record.url,
        method: record.method
      }));
      return record;
    }

    function update(requestId, changes) {
      const record = find(requestId);
      if (!record) return null;
      Object.assign(record, changes);
      if (changes.headers) record.flags = analysis.analyzeRequest(record);
      bus.emit(events.make(events.TYPES.STORE_UPDATED, { requestId: requestId }));
      return record;
    }

    bus.subscribe(events.TYPES.CAPTURE_STARTED, () => {
      requests = [];
    });

    bus.subscribe(events.TYPES.NETWORK_REQUEST, (event) => {
      capture(event);
    });

    bus.subscribe(events.TYPES.NETWORK_HEADERS, (event) => {
      const record = find(event.requestId);
      if (!record) return;
      update(event.requestId, {
        headers: Object.assign({}, record.headers, event.headers || {})
      });
    });

    bus.subscribe(events.TYPES.NETWORK_RESPONSE, (event) => {
      update(event.requestId, {
        status: event.status || null,
        statusText: String(event.statusText || ''),
        mimeType: String(event.mimeType || ''),
        responseHeaders: Object.assign({}, event.headers || {})
      });
    });

    bus.subscribe(events.TYPES.NETWORK_RESPONSE_HEADERS, (event) => {
      const record = find(event.requestId);
      if (!record) return;
      update(event.requestId, {
        responseHeaders: Object.assign({}, record.responseHeaders, event.headers || {})
      });
    });

    bus.subscribe(events.TYPES.NETWORK_FAILED, (event) => {
      update(event.requestId, { error: String(event.error || 'Request failed') });
    });

    bus.subscribe(events.TYPES.BODY_CAPTURED, (event) => {
      if (event.kind === 'request') {
        update(event.requestId, { postData: event.body });
        return;
      }
      update(event.requestId, {
        responseBody: event.body,
        bodyTruncated: Boolean(event.truncated)
      });
    });

    bus.subscribe(events.TYPES.BODY_SKIPPED, (event) => {
      update(event.requestId, { bodyError: event.reason });
    });

    return {
      find: find,
      latest: () => requests[0] || null,
      list: () => requests.slice(),
      summaries: () => requests.map(analysis.summarize),
      count: () => requests.length,
      all: () => requests
    };
  }

  global.TrawlStore = { create: createStore };
})(typeof globalThis !== 'undefined' ? globalThis : this);
