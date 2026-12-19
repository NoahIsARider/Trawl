(function (global) {
  'use strict';

  const FORMATS = [
    { value: 'curl', label: 'cURL' },
    { value: 'requests', label: 'Python requests' },
    { value: 'httpx', label: 'Python httpx' },
    { value: 'playwright', label: 'Playwright' },
    { value: 'scrapy', label: 'Scrapy' },
    { value: 'fetch', label: 'JS fetch' },
    { value: 'json', label: 'Raw JSON' },
    { value: 'headers', label: 'Headers Text' },
    { value: 'cookies_txt', label: 'cookies.txt' },
    { value: 'pandas', label: 'pandas' }
  ];

  function headerEntries(headers) {
    if (!headers || typeof headers !== 'object') return [];
    return Object.entries(headers).map(([name, value]) => [
      String(name),
      Array.isArray(value) ? value.join(', ') : String(value == null ? '' : value)
    ]);
  }

  function shellQuote(value) {
    return "'" + String(value == null ? '' : value).replace(/'/g, "'\\''") + "'";
  }

  function jsLiteral(value) {
    return JSON.stringify(value == null ? '' : String(value));
  }

  function pythonLiteral(value) {
    if (value === null || value === undefined) return 'None';
    if (typeof value === 'boolean') return value ? 'True' : 'False';
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'None';
    if (typeof value === 'string') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(pythonLiteral).join(', ') + ']';
    if (typeof value === 'object') {
      const entries = Object.entries(value).map(
        ([key, item]) => JSON.stringify(key) + ': ' + pythonLiteral(item)
      );
      return '{' + entries.join(', ') + '}';
    }
    return 'None';
  }

  function cookieMap(cookies) {
    const map = {};
    for (const cookie of cookies || []) {
      if (cookie && cookie.name) map[cookie.name] = cookie.value == null ? '' : String(cookie.value);
    }
    return map;
  }

  function domainMatches(cookieDomain, url) {
    try {
      const host = new URL(url).hostname.toLowerCase();
      const domain = String(cookieDomain || '').replace(/^\./, '').toLowerCase();
      return !domain || host === domain || host.endsWith('.' + domain);
    } catch (_) {
      return true;
    }
  }

  function cookiesForUrl(cookies, url) {
    return (cookies || []).filter((cookie) => domainMatches(cookie && cookie.domain, url));
  }

  function cookieHeader(cookies, url) {
    const pairs = cookiesForUrl(cookies, url)
      .filter((cookie) => cookie && cookie.name)
      .sort((a, b) => String(b.domain || '').length - String(a.domain || '').length)
      .map((cookie) => cookie.name + '=' + (cookie.value == null ? '' : cookie.value));
    return pairs.join('; ');
  }

  function requestOf(bundle) {
    const request = (bundle && bundle.request) || {};
    return {
      url: String(request.url || ''),
      method: String(request.method || 'GET').toUpperCase(),
      headers: headerEntries(request.headers),
      body: typeof request.postData === 'string' ? request.postData : ''
    };
  }

  function curl(bundle) {
    const request = requestOf(bundle);
    const lines = ['curl -X ' + request.method + ' ' + shellQuote(request.url) + ' \\'];
    for (const [name, value] of request.headers) {
      lines.push('  -H ' + shellQuote(name + ': ' + value) + ' \\');
    }
    if (request.body) {
      lines.push('  --data-raw ' + shellQuote(request.body));
    } else {
      lines[lines.length - 1] = lines[lines.length - 1].replace(/ \\$/, '');
    }
    return lines.join('\n');
  }

  function requests(bundle) {
    const request = requestOf(bundle);
    const cookies = pythonLiteral(cookieMap(bundle && bundle.cookies));
    const headers = pythonLiteral(Object.fromEntries(request.headers));
    const body = pythonLiteral(request.body);
    return [
      'import requests',
      '',
      'SESSION_COOKIES = ' + cookies,
      'HEADERS = ' + headers,
      'URL = ' + jsLiteral(request.url),
      'BODY = ' + body,
      '',
      'session = requests.Session()',
      'session.cookies.update(SESSION_COOKIES)',
      'response = session.request(',
      '    ' + jsLiteral(request.method) + ',',
      '    URL,',
      '    headers=HEADERS,',
      '    data=BODY if BODY else None,',
      ')',
      'print(response.status_code)',
      'print(response.text)'
    ].join('\n');
  }

  function httpx(bundle) {
    const request = requestOf(bundle);
    const cookies = pythonLiteral(cookieMap(bundle && bundle.cookies));
    const headers = pythonLiteral(Object.fromEntries(request.headers));
    const body = pythonLiteral(request.body);
    return [
      'import os',
      'import httpx',
      '',
      'SESSION_COOKIES = ' + cookies,
      'HEADERS = ' + headers,
      'URL = ' + jsLiteral(request.url),
      'BODY = ' + body,
      'PROXY = os.getenv("HTTPS_PROXY") or os.getenv("HTTP_PROXY")',
      '',
      'with httpx.Client(',
      '    cookies=SESSION_COOKIES,',
      '    headers=HEADERS,',
      '    proxy=PROXY,',
      '    follow_redirects=True,',
      ') as client:',
      '    response = client.request(',
      '        ' + jsLiteral(request.method) + ',',
      '        URL,',
      '        content=BODY.encode("utf-8") if BODY else None,',
      '    )',
      '    print(response.status_code)',
      '    print(response.text)'
    ].join('\n');
  }

  function playwrightState(cookies) {
    return {
      cookies: (cookies || []).filter((cookie) => cookie && cookie.name).map((cookie) => ({
        name: String(cookie.name),
        value: String(cookie.value == null ? '' : cookie.value),
        domain: String(cookie.domain || ''),
        path: String(cookie.path || '/'),
        expires: typeof cookie.expirationDate === 'number' ? Math.floor(cookie.expirationDate) : -1,
        httpOnly: Boolean(cookie.httpOnly),
        secure: Boolean(cookie.secure),
        sameSite: /strict/i.test(cookie.sameSite || '')
          ? 'Strict'
          : /none|no_restriction/i.test(cookie.sameSite || '')
            ? 'None'
            : 'Lax'
      })),
      origins: []
    };
  }

  function playwright(bundle) {
    const request = requestOf(bundle);
    const state = playwrightState(bundle && bundle.cookies);
    const headers = Object.fromEntries(request.headers.filter(([name]) => name.toLowerCase() !== 'cookie'));
    return [
      'from playwright.sync_api import sync_playwright',
      '',
      'STORAGE_STATE = ' + pythonLiteral(state),
      'URL = ' + jsLiteral(request.url),
      'HEADERS = ' + pythonLiteral(headers),
      'BODY = ' + pythonLiteral(request.body),
      '',
      'with sync_playwright() as p:',
      '    browser = p.chromium.launch(headless=True)',
      '    context = browser.new_context(storage_state=STORAGE_STATE)',
      '    page = context.new_page()',
      '    page.goto(URL, wait_until="domcontentloaded")',
      '    response = context.request.fetch(',
      '        URL,',
      '        method=' + jsLiteral(request.method) + ',',
      '        headers=HEADERS,',
      '        data=BODY if BODY else None,',
      '    )',
      '    print(response.status)',
      '    print(response.text())',
      '    browser.close()'
    ].join('\n');
  }

  function scrapy(bundle) {
    const request = requestOf(bundle);
    const cookies = pythonLiteral(cookieMap(bundle && bundle.cookies));
    const headers = pythonLiteral(Object.fromEntries(request.headers));
    const body = pythonLiteral(request.body);
    return [
      'import scrapy',
      '',
      '',
      'class TrawlSpider(scrapy.Spider):',
      '    name = "trawl"',
      '    allowed_domains = []',
      '',
      '    def start_requests(self):',
      '        yield scrapy.Request(',
      '            url=' + jsLiteral(request.url) + ',',
      '            method=' + jsLiteral(request.method) + ',',
      '            headers=' + headers + ',',
      '            cookies=' + cookies + ',',
      '            body=body if body else None,',
      '            callback=self.parse,',
      '            dont_filter=True,',
      '        )',
      '',
      '    def parse(self, response):',
      '        yield {"url": response.url, "status": response.status, "text": response.text[:2000]}'
    ].join('\n');
  }

  function fetch(bundle) {
    const request = requestOf(bundle);
    const browserHeaders = Object.fromEntries(
      request.headers.filter(([name]) => name.toLowerCase() !== 'cookie')
    );
    const hadCookie = request.headers.some(([name]) => name.toLowerCase() === 'cookie');
    const lines = [
      'const url = ' + jsLiteral(request.url) + ';',
      'const headers = ' + JSON.stringify(browserHeaders, null, 2) + ';',
      ''
    ];
    if (hadCookie) {
      lines.push('// Cookies are sent by the browser for the current origin.');
    }
    lines.push('const response = await fetch(url, {');
    lines.push('  method: ' + jsLiteral(request.method) + ',');
    lines.push('  headers,');
    lines.push('  credentials: "include",');
    if (request.body) lines.push('  body: ' + jsLiteral(request.body) + ',');
    lines.push('});');
    lines.push('console.log(response.status, await response.text());');
    return lines.join('\n');
  }

  function rawJson(bundle) {
    return JSON.stringify({
      cookies: (bundle && bundle.cookies) || [],
      request: (bundle && bundle.request) || null,
      data: (bundle && bundle.data) || null,
      paths: (bundle && bundle.paths) || []
    }, null, 2);
  }

  function headersText(bundle) {
    const request = requestOf(bundle);
    const lines = ['# ' + request.method + ' ' + request.url];
    for (const [name, value] of request.headers) lines.push(name + ': ' + value);
    if (!request.headers.some(([name]) => name.toLowerCase() === 'cookie')) {
      const cookie = cookieHeader(bundle && bundle.cookies, request.url);
      if (cookie) lines.push('Cookie: ' + cookie);
    }
    return lines.join('\n');
  }

  function cookiesTxt(bundle) {
    const lines = ['# Netscape HTTP Cookie File'];
    for (const cookie of bundle && bundle.cookies ? bundle.cookies : []) {
      if (!cookie || !cookie.name) continue;
      const domain = String(cookie.domain || '').replace(/^\./, '');
      const includeDomain = String(cookie.domain || '').startsWith('.') ? 'TRUE' : 'FALSE';
      const path = String(cookie.path || '/');
      const secure = cookie.secure ? 'TRUE' : 'FALSE';
      const expiry = Math.floor(Number(cookie.expirationDate) || 0);
      const httpOnly = cookie.httpOnly ? '#HttpOnly_' : '';
      lines.push([
        httpOnly + domain,
        includeDomain,
        path,
        secure,
        String(expiry),
        cookie.name,
        cookie.value == null ? '' : String(cookie.value)
      ].join('\t'));
    }
    return lines.join('\n');
  }

  function pandas(bundle) {
    const data = (bundle && bundle.data) || {};
    const tables = Array.isArray(data.tables) ? data.tables : [];
    const nested = {};
    for (const key of ['jsonLd', 'nextData', 'nuxtData', 'cards']) {
      if (data[key] != null) nested[key] = data[key];
    }
    return [
      'import pandas as pd',
      '',
      'TABLES = ' + pythonLiteral(tables),
      'NESTED = ' + pythonLiteral(nested),
      '',
      'frames = []',
      'for index, rows in enumerate(TABLES):',
      '    rows = rows or []',
      '    header = rows[0] if rows else []',
      '    frames.append(pd.DataFrame(rows[1:], columns=header))',
      'for name, value in NESTED.items():',
      '    frames.append(pd.json_normalize(value, sep=".").add_prefix(name + "."))',
      'for index, frame in enumerate(frames):',
      '    print("--- frame", index, "---")',
      '    print(frame.head(20).to_string())'
    ].join('\n');
  }

  const IMPLEMENTATIONS = {
    curl,
    requests,
    httpx,
    playwright,
    scrapy,
    fetch,
    json: rawJson,
    headers: headersText,
    cookies_txt: cookiesTxt,
    pandas
  };

  function safeTemplate(bundle) {
    const captured = bundle || {};
    const request = captured.request;
    const method = String(request && request.method || 'GET').toUpperCase();
    const methods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
    return {
      cookies: [],
      request: request ? {
        url: 'https://example.invalid/replace-with-endpoint',
        method: methods.includes(method) ? method : 'GET',
        headers: {}
      } : null,
      data: null,
      paths: []
    };
  }

  function formatBundle(bundle, format) {
    const fn = IMPLEMENTATIONS[format] || IMPLEMENTATIONS.json;
    return fn(bundle || {});
  }

  function formatForPart(bundle, format, part) {
    const payload = bundle || {};
    if (part === 'bundle') return formatBundle(payload, format);
    if (part === 'cookies') {
      if (format === 'cookies_txt' || format === 'json' || format === 'playwright') {
        return formatBundle(payload, format);
      }
      return JSON.stringify(cookieMap(payload.cookies), null, 2);
    }
    if (part === 'request') {
      if (format === 'cookies_txt') return formatBundle(payload, 'headers');
      return formatBundle(Object.assign({}, payload, { data: null, paths: [] }), format);
    }
    if (part === 'data') {
      if (format === 'pandas') return formatBundle(payload, 'pandas');
      return JSON.stringify(payload.data || {}, null, 2);
    }
    return formatBundle(payload, format);
  }

  const FILE_EXTENSIONS = {
    curl: 'sh',
    requests: 'py',
    httpx: 'py',
    playwright: 'py',
    scrapy: 'py',
    fetch: 'js',
    json: 'json',
    headers: 'txt',
    cookies_txt: 'txt',
    pandas: 'py'
  };

  function exportTargetFor(format) {
    if (format === 'cookies_txt') return 'cookies';
    if (format === 'pandas') return 'data';
    if (format === 'json') return 'bundle';
    return 'request';
  }

  function exportFileName(format) {
    const key = String(format || 'json');
    const safeKey = key.replace(/[^a-z0-9_]+/gi, '-');
    return 'trawl-' + safeKey + '.' + (FILE_EXTENSIONS[key] || 'txt');
  }

  global.TrawlExporters = {
    FORMATS,
    headerEntries,
    cookieMap,
    cookieHeader,
    pythonLiteral,
    formatBundle,
    formatForPart,
    safeTemplate,
    exportTargetFor,
    exportFileName
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
