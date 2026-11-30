/**
 * Trawl event contract.
 *
 * Two families, and the split matters:
 *
 *   network.*  capture.*   initiating events — what happened in the browser
 *                          or was asked for. Emitted by the adapter only.
 *   store.*    body.*      processing events — what a processor did, advertised
 *   session.*              to the rest of the system.
 *
 * A processing event is always emitted, even when nothing subscribes. That is
 * the extension hook: a future exporter or badge counter subscribes without a
 * single edit to the emitter. If nobody listens the event is recorded in the
 * bus history and forgotten.
 */
(function (global) {
  'use strict';

  const TYPES = Object.freeze({
    // initiating
    CAPTURE_STARTED: 'capture.started',
    CAPTURE_STOPPED: 'capture.stopped',
    NETWORK_REQUEST: 'network.request',
    NETWORK_HEADERS: 'network.headers',
    NETWORK_RESPONSE: 'network.response',
    NETWORK_RESPONSE_HEADERS: 'network.response-headers',
    NETWORK_FINISHED: 'network.finished',
    NETWORK_FAILED: 'network.failed',
    // processing
    STORE_CAPTURED: 'store.captured',
    STORE_UPDATED: 'store.updated',
    STORE_DROPPED: 'store.dropped',
    BODY_CAPTURED: 'body.captured',
    BODY_SKIPPED: 'body.skipped',
    SESSION_SAVED: 'session.saved',
    SESSION_CLEARED: 'session.cleared'
  });

  const KNOWN = new Set(Object.values(TYPES));

  function make(type, payload) {
    if (!KNOWN.has(type)) throw new Error('unknown Trawl event type: ' + type);
    // Payload first, envelope last: a payload field can never rename the event.
    return Object.assign({}, payload || {}, { type: type, at: Date.now() });
  }

  function initiating(type) {
    return type.indexOf('capture.') === 0 || type.indexOf('network.') === 0;
  }

  global.TrawlEvents = { TYPES: TYPES, make: make, isInitiating: initiating };
})(typeof globalThis !== 'undefined' ? globalThis : this);
