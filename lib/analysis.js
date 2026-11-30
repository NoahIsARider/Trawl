/**
 * Pure request analysis — no chrome APIs, no state.
 *
 * These functions used to live inside the background switch statement. They
 * are the part worth reusing (the popup and any future exporter want the same
 * flags), and keeping them pure is what makes them testable without a browser.
 */
(function (global) {
  'use strict';

  const MAX_BODY_CHARS = 200000;
  const SIGNED_HEADER_PATTERN = /^(authorization|proxy-authorization|x-sign|x-signature|x-signed|x-csrf-token|x-xsrf-token|x-api-key|x-auth-token|x-access-token|x-amz-security-token)/i;
  const LOGIN_COOKIE_PATTERN = /(session|token|auth|sid|uid|login|jwt|pass)/i;

  function analyzeRequest(request) {
    const entries = Object.entries((request && request.headers) || {}).map(([name, value]) => [
      String(name).toLowerCase(),
      Array.isArray(value) ? value.join(', ') : String(value == null ? '' : value)
    ]);
    const signedHeaders = entries
      .filter(([name]) => SIGNED_HEADER_PATTERN.test(name))
      .map(([name]) => name);
    const cookieEntry = entries.find(([name]) => name === 'cookie');
    const cookieNames = cookieEntry
      ? cookieEntry[1].split(';').map((part) => part.trim().split('=')[0]).filter(Boolean)
      : [];
    const authCookieNames = cookieNames.filter((name) => LOGIN_COOKIE_PATTERN.test(name));
    return {
      signed: signedHeaders.length > 0,
      signedHeaders: signedHeaders,
      hasCookie: cookieNames.length > 0,
      authCookie: cookieNames.length > 0,
      authCookieNames: authCookieNames
    };
  }

  function requestPath(url) {
    try {
      return new URL(String(url || '')).pathname;
    } catch (_) {
      return String(url || '');
    }
  }

  function summarize(request) {
    if (!request) return null;
    return {
      id: request.id,
      url: request.url,
      path: requestPath(request.url),
      method: request.method,
      status: request.status || null,
      timestamp: request.timestamp,
      error: request.error || null,
      hasBody: Boolean(request.responseBody),
      flags: request.flags
    };
  }

  function trimBody(body, maxChars) {
    const limit = maxChars || MAX_BODY_CHARS;
    const text = String(body || '');
    if (text.length <= limit) return { body: text, truncated: false };
    return { body: text.slice(0, limit) + '\n[truncated by Trawl]', truncated: true };
  }

  global.TrawlAnalysis = {
    MAX_BODY_CHARS: MAX_BODY_CHARS,
    analyzeRequest: analyzeRequest,
    requestPath: requestPath,
    summarize: summarize,
    trimBody: trimBody
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
