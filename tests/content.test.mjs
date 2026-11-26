import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

function makeElement(options = {}) {
  const classList = new Set(options.classes || []);
  Object.defineProperty(classList, 'length', { get: () => classList.size });
  return {
    tagName: options.tagName || 'DIV',
    id: options.id || '',
    className: (options.classes || []).join(' '),
    classList,
    children: options.children || [],
    textContent: options.text || '',
    name: options.name || '',
    property: options.property || '',
    content: options.content || '',
    querySelectorAll(selector) {
      if (selector === 'tr') return options.rows || [];
      if (selector === 'th,td') return options.cells || [];
      if (selector === 'img') return [];
      return [];
    },
    contains(other) {
      return (options.children || []).some(
        (child) => child === other || (child.contains && child.contains(other))
      );
    }
  };
}

function loadContentScript() {
  const code = readFileSync(new URL('../content.js', import.meta.url), 'utf8');
  const listeners = [];
  const ldScript = makeElement({ tagName: 'SCRIPT', text: '{"@type":"Product","name":"Widget"}' });
  const tableRows = [
    makeElement({ tagName: 'TR', cells: [makeElement({ tagName: 'TH', text: 'name' }), makeElement({ tagName: 'TH', text: 'price' })] }),
    makeElement({ tagName: 'TR', cells: [makeElement({ tagName: 'TD', text: 'Widget' }), makeElement({ tagName: 'TD', text: '9' })] })
  ];
  const table = makeElement({ tagName: 'TABLE', rows: tableRows });
  const cards = [0, 1, 2].map((index) =>
    makeElement({ classes: ['item'], text: 'Card ' + index })
  );
  const cardParent = makeElement({ classes: ['list'], children: cards });
  const meta = makeElement({ tagName: 'META', name: 'description', content: 'demo page' });

  const sandbox = {
    console,
    JSON,
    Object,
    Array,
    Map,
    Set,
    Date,
    String,
    Number,
    Boolean,
    Math,
    document: {
      title: 'Demo Page',
      querySelectorAll(selector) {
        if (selector === 'script[type="application/ld+json"]') return [ldScript];
        if (selector === 'table') return [table];
        if (selector === 'meta') return [meta];
        if (selector === 'div, ul, section, article, ol') return [cardParent];
        return [];
      }
    },
    window: { __NEXT_DATA__: { page: 'demo', props: { items: [{ id: 1 }] } } },
    location: { href: 'https://example.com/product' },
    chrome: { runtime: { onMessage: { addListener(fn) { listeners.push(fn); } } } }
  };

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return { listeners, sandbox };
}

test('content script extracts all structured sources and field paths', () => {
  const { listeners } = loadContentScript();
  assert.equal(listeners.length, 1);

  let response;
  listeners[0]({ type: 'GET_DATA' }, {}, (value) => { response = value; });
  assert.ok(response && response.data);

  const data = response.data;
  assert.equal(data.jsonLd[0]['@type'], 'Product');
  assert.equal(data.nextData.page, 'demo');
  assert.equal(data.tables[0][1][0], 'Widget');
  assert.equal(data.cards[0].count, 3);
  assert.equal(data.cards[0].items[0].text, 'Card 0');
  assert.equal(data.meta[0].name, 'description');
  assert.ok(data.paths.includes('nextData.page'));
  assert.ok(data.paths.includes('nextData.props.items[0].id'));
});

test('collectPaths respects depth and array limits', () => {
  const { sandbox } = loadContentScript();
  const paths = [];
  sandbox.TrawlContent.collectPaths(
    { a: { b: { c: { d: { e: 'too deep' } } } }, list: [{ id: 1 }] },
    'root',
    paths,
    0
  );
  assert.ok(paths.includes('root.a'));
  assert.ok(paths.includes('root.list[0].id'));
  assert.ok(paths.includes('root.a.b.c.d'));
  assert.ok(!paths.includes('root.a.b.c.d.e'));
});
