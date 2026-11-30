/**
 * The body processor — the only part that talks to the debugger for payloads.
 *
 * It runs off the event stream instead of inside the CDP handler, so a slow
 * response body no longer delays the next request event. Failures become
 * body.skipped events; the store records the reason and carries on.
 */
(function (global) {
  'use strict';

  function attach(bus, deps) {
    const events = global.TrawlEvents;
    const analysis = global.TrawlAnalysis;

    async function readPostData(requestId) {
      const result = await deps.sendCommand(deps.source(), 'Network.getRequestPostData', {
        requestId: requestId
      });
      return String(result && result.postData ? result.postData : '');
    }

    async function readResponseBody(requestId) {
      const result = await deps.sendCommand(deps.source(), 'Network.getResponseBody', {
        requestId: requestId
      });
      let body = String(result && result.body ? result.body : '');
      if (result && result.base64Encoded && typeof atob === 'function') {
        try {
          body = atob(body);
        } catch (_) {
          return { skipped: 'Binary body omitted' };
        }
      }
      return { body: body };
    }

    bus.subscribe(events.TYPES.NETWORK_REQUEST, async (event) => {
      if (!event.hasPostData || event.postData) return;
      try {
        const body = await readPostData(event.requestId);
        if (!body) return;
        bus.emit(events.make(events.TYPES.BODY_CAPTURED, {
          requestId: event.requestId, kind: 'request', body: body
        }));
      } catch (error) {
        bus.emit(events.make(events.TYPES.BODY_SKIPPED, {
          requestId: event.requestId, reason: messageOf(error)
        }));
      }
    });

    bus.subscribe(events.TYPES.NETWORK_FINISHED, async (event) => {
      try {
        const result = await readResponseBody(event.requestId);
        if (result.skipped) {
          bus.emit(events.make(events.TYPES.BODY_SKIPPED, {
            requestId: event.requestId, reason: result.skipped
          }));
          return;
        }
        const limited = analysis.trimBody(result.body);
        bus.emit(events.make(events.TYPES.BODY_CAPTURED, {
          requestId: event.requestId,
          kind: 'response',
          body: limited.body,
          truncated: limited.truncated
        }));
      } catch (error) {
        bus.emit(events.make(events.TYPES.BODY_SKIPPED, {
          requestId: event.requestId, reason: messageOf(error)
        }));
      }
    });

    return { attached: true };
  }

  function messageOf(error) {
    return String(error && error.message ? error.message : error);
  }

  global.TrawlBodies = { attach: attach };
})(typeof globalThis !== 'undefined' ? globalThis : this);
