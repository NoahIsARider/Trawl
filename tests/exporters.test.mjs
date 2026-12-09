import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import '../exporters.js';

const E = globalThis.TrawlExporters;

const bundle = {
  cookies: [
    {
      name: 'session',
      value: 'abc',
      domain: '.example.com',
      path: '/',
      secure: true,
      httpOnly: true,
      expirationDate: 1800000000,
      sameSite: 'NoRestriction'
    },
    { name: 'theme', value: 'dark', domain: 'example.com', path: '/', secure: false, httpOnly: false }
  ],
  request: {
    id: 'r1',
    url: "https://api.example.com/v1/orders?q=a'b",
    method: 'POST',
    headers: {
      authorization: 'Bearer token',
      'content-type': 'application/json',
      cookie: 'session=abc; theme=dark',
      'x-sign': 'signature',
      accept: 'application/json'
    },
    postData: '{"sku":"A-1"}',
    status: 200,
    responseHeaders: { 'content-type': 'application/json' },
    responseBody: '{"ok":true}'
  },
  data: {
    jsonLd: [{ '@type': 'Product' }],
    nextData: { props: { pageProps: { items: [1, 2] } } },
    tables: [['name', 'price'], ['Widget', '9']],
    cards: [],
    meta: [{ name: 'description', content: 'demo' }],
    paths: ['nextData.props.pageProps.items']
  },
  paths: ['nextData.props.pageProps.items']
};

test('registers exactly ten export formats', () => {
  assert.equal(E.FORMATS.length, 10);
  assert.deepEqual(
    E.FORMATS.map((format) => format.value),
    ['curl', 'requests', 'httpx', 'playwright', 'scrapy', 'fetch', 'json', 'headers', 'cookies_txt', 'pandas']
  );
});

test('every format produces non-empty output without undefined values', () => {
  for (const format of E.FORMATS) {
    const output = E.formatBundle(bundle, format.value);
    assert.equal(typeof output, 'string', format.value);
    assert.ok(output.length > 20, format.value);
    assert.ok(!output.includes('undefined'), format.value);
  }
});

test('cURL includes the method, captured headers and request body', () => {
  const output = E.formatBundle(bundle, 'curl');
  assert.match(output, /^curl -X POST /);
  assert.ok(output.includes('Bearer token'));
  assert.ok(output.includes('--data-raw'));
  assert.ok(output.includes('A-1'));
});

test('Python requests and httpx include sessions, cookies and proxy support', () => {
  const requests = E.formatBundle(bundle, 'requests');
  assert.match(requests, /requests\.Session\(\)/);
  assert.match(requests, /session\.cookies\.update/);
  assert.match(requests, /session\.request\(/);

  const httpx = E.formatBundle(bundle, 'httpx');
  assert.match(httpx, /httpx\.Client\(/);
  assert.match(httpx, /HTTPS_PROXY/);
  assert.match(httpx, /proxy=PROXY/);
});

test('Playwright and Scrapy templates are structurally complete', () => {
  const playwright = E.formatBundle(bundle, 'playwright');
  assert.match(playwright, /storage_state=STORAGE_STATE/);
  assert.match(playwright, /context\.request\.fetch\(/);
  assert.match(playwright, /"session"/);

  const scrapy = E.formatBundle(bundle, 'scrapy');
  assert.match(scrapy, /class TrawlSpider\(scrapy\.Spider\)/);
  assert.match(scrapy, /def start_requests/);
  assert.match(scrapy, /yield scrapy\.Request\(/);
});

test('JS fetch omits the forbidden Cookie header and keeps credentials', () => {
  const output = E.formatBundle(bundle, 'fetch');
  assert.ok(output.includes('await fetch(url'));
  assert.ok(output.includes('credentials: "include"'));
  assert.ok(!output.includes('"cookie"'));
  assert.doesNotThrow(() => new Function('return (async () => {' + output + '})'));
});

test('Raw JSON preserves request and response data', () => {
  const output = JSON.parse(E.formatBundle(bundle, 'json'));
  assert.equal(output.request.responseBody, '{"ok":true}');
  assert.equal(output.cookies[0].httpOnly, true);
  assert.deepEqual(output.paths, bundle.paths);
});

test('Headers Text and cookies.txt use their required wire formats', () => {
  const headers = E.formatBundle(bundle, 'headers');
  assert.ok(headers.startsWith('# POST https://api.example.com/v1/orders'));
  assert.ok(headers.includes('authorization: Bearer token'));

  const cookies = E.formatBundle(bundle, 'cookies_txt');
  assert.ok(cookies.startsWith('# Netscape HTTP Cookie File'));
  assert.ok(cookies.includes('#HttpOnly_example.com\tTRUE\t/\tTRUE\t1800000000\tsession\tabc'));
});

test('pandas handles table rows and nested JSON sources', () => {
  const output = E.formatBundle(bundle, 'pandas');
  assert.match(output, /pd\.DataFrame\(rows\[1:\], columns=header\)/);
  assert.match(output, /pd\.json_normalize/);
  assert.match(output, /NESTED = /);
});

test('copy buttons route through the selected format', () => {
  assert.ok(E.formatForPart(bundle, 'cookies_txt', 'cookies').startsWith('# Netscape'));
  assert.ok(E.formatForPart(bundle, 'cookies_txt', 'request').startsWith('# POST '));
  assert.ok(E.formatForPart(bundle, 'pandas', 'data').includes('pd.DataFrame'));
  assert.ok(E.formatForPart(bundle, 'curl', 'cookies').includes('session'));
});

test('pythonLiteral maps JSON null and booleans to Python literals', () => {
  assert.equal(
    E.pythonLiteral({ a: null, b: true, c: false }),
    '{"a": None, "b": True, "c": False}'
  );
});

test('download targets and file names match each format', () => {
  assert.equal(E.exportTargetFor('cookies_txt'), 'cookies');
  assert.equal(E.exportTargetFor('pandas'), 'data');
  assert.equal(E.exportTargetFor('json'), 'bundle');
  assert.equal(E.exportTargetFor('curl'), 'request');

  assert.equal(E.exportFileName('curl'), 'trawl-curl.sh');
  assert.equal(E.exportFileName('requests'), 'trawl-requests.py');
  assert.equal(E.exportFileName('fetch'), 'trawl-fetch.js');
  assert.equal(E.exportFileName('json'), 'trawl-json.json');
  assert.equal(E.exportFileName('headers'), 'trawl-headers.txt');
  assert.equal(E.exportFileName('cookies_txt'), 'trawl-cookies_txt.txt');
});

test('bundle target preserves cookies, request and data for file export', () => {
  const output = JSON.parse(E.formatForPart(bundle, 'json', 'bundle'));
  assert.equal(output.cookies.length, 2);
  assert.equal(output.request.id, 'r1');
  assert.equal(output.data.tables[0][0], 'name');
});

test('generated Python code parses when Python is available', (t) => {
  for (const format of ['requests', 'httpx', 'playwright', 'scrapy', 'pandas']) {
    const result = spawnSync('python', ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], {
      input: E.formatBundle(bundle, format),
      encoding: 'utf8'
    });
    if (result.error) return t.skip('Python not available');
    assert.equal(result.status, 0, format + ': ' + result.stderr);
  }
});

test('safe templates omit captured values across every format and export target', () => {
  const captured = structuredClone(bundle);
  captured.request.url = 'https://user-secret:pass-secret@private-secret.test/path-secret?q=query-secret#fragment-secret';
  captured.request.headers['X-Api-Key'] = 'header-secret';
  captured.request.postData = 'body-secret';
  captured.request.responseBody = 'response-secret';
  captured.cookies[0].value = 'cookie-secret';
  captured.data.nextData.secret = 'page-secret';
  captured.paths = ['path-secret'];
  const safe = E.safeTemplate(captured);
  for (const { value: format } of E.FORMATS) {
    for (const target of ['bundle', 'cookies', 'request', 'data']) {
      assert.doesNotMatch(E.formatForPart(safe, format, target), /-secret/);
    }
  }
  assert.equal(safe.request.method, 'POST');
  assert.equal(safe.request.url, 'https://example.invalid/replace-with-endpoint');
  assert.equal(captured.cookies[0].value, 'cookie-secret');
});
