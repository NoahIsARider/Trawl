(function () {
  'use strict';

  const MAX_VALUE_CHARS = 250000;
  const MAX_CARD_GROUPS = 3;
  const MAX_CARDS_PER_GROUP = 30;

  function normalizeText(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function safeValue(value) {
    try {
      const json = JSON.stringify(value);
      if (json && json.length > MAX_VALUE_CHARS) {
        return { __truncated: true, preview: json.slice(0, MAX_VALUE_CHARS) };
      }
      return value;
    } catch (_) {
      return { __unserializable: true, type: typeof value };
    }
  }

  function collectPaths(value, prefix, out, depth) {
    if (!out || out.length >= 80 || depth > 3) return;
    if (Array.isArray(value)) {
      if (value.length) collectPaths(value[0], String(prefix || '') + '[0]', out, depth + 1);
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const key of Object.keys(value).slice(0, 30)) {
      const path = (prefix ? prefix + '.' : '') + key;
      out.push(path);
      collectPaths(value[key], path, out, depth + 1);
    }
  }

  function extractTables() {
    return [...document.querySelectorAll('table')].slice(0, 3).map((table) =>
      [...table.querySelectorAll('tr')]
        .slice(0, 100)
        .map((row) =>
          [...row.querySelectorAll('th,td')]
            .slice(0, 50)
            .map((cell) => normalizeText(cell.textContent))
        )
        .filter((row) => row.length)
    );
  }

  function extractMeta() {
    return [...document.querySelectorAll('meta')]
      .filter((meta) => meta.name || meta.property)
      .map((meta) => ({ name: String(meta.name || meta.property), content: String(meta.content || '') }))
      .slice(0, 20);
  }

  function signature(element) {
    const classes = [...(element.classList || [])].sort().join('.');
    const childTags = (element.children || []).map((child) => String(child.tagName || '').toLowerCase()).join(',');
    return String(element.tagName || '').toLowerCase() + '.' + classes + '|' + childTags;
  }

  function describe(element) {
    const tag = String(element.tagName || 'element').toLowerCase();
    const id = element.id ? '#' + element.id : '';
    const classes = [...(element.classList || [])].slice(0, 3).map((name) => '.' + name).join('');
    return tag + id + classes;
  }

  function imageCount(element) {
    if (!element || typeof element.querySelectorAll !== 'function') return 0;
    return element.querySelectorAll('img').length;
  }

  function detectCards() {
    const candidates = [...document.querySelectorAll('div, ul, section, article, ol')];
    const groups = [];

    for (const element of candidates) {
      const children = [...(element.children || [])].filter(
        (child) => !['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(String(child.tagName || '').toUpperCase())
      );
      if (children.length < 3 || children.length > 200) continue;

      const counts = new Map();
      for (const child of children) {
        const key = signature(child);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      if (!best || best[1] < 3) continue;

      const similar = children.filter((child) => signature(child) === best[0]).slice(0, MAX_CARDS_PER_GROUP);
      const score = similar.length * 10 + (similar[0].classList ? similar[0].classList.length : 0) * 5;
      groups.push({ element, similar, signature: best[0], score });
    }

    groups.sort((a, b) => b.score - a.score);
    const chosen = [];
    for (const group of groups) {
      const overlaps = chosen.some(
        (item) => item.element.contains && (item.element.contains(group.element) || group.element.contains(item.element))
      );
      if (overlaps) continue;
      chosen.push(group);
      if (chosen.length >= MAX_CARD_GROUPS) break;
    }

    return chosen.map((group) => ({
      selector: describe(group.element),
      signature: group.signature,
      count: group.similar.length,
      items: group.similar.map((child) => ({
        text: normalizeText(child.textContent).slice(0, 400),
        className: String(child.className || ''),
        images: imageCount(child)
      }))
    }));
  }

  function extract() {
    const data = {
      capturedAt: new Date().toISOString(),
      url: typeof location !== 'undefined' ? String(location.href || '') : '',
      title: typeof document !== 'undefined' ? normalizeText(document.title) : '',
      jsonLd: [],
      nextData: null,
      nuxtData: null,
      tables: extractTables(),
      cards: detectCards(),
      meta: extractMeta()
    };

    const jsonLdElements = [...document.querySelectorAll('script[type="application/ld+json"]')];
    data.jsonLd = jsonLdElements
      .map((script) => {
        try {
          return safeValue(JSON.parse(String(script.textContent || '')));
        } catch (_) {
          return null;
        }
      })
      .filter(Boolean);

    if (typeof window !== 'undefined' && window.__NEXT_DATA__) {
      data.nextData = safeValue(window.__NEXT_DATA__);
    }
    if (typeof window !== 'undefined' && window.__NUXT__) {
      const nuxt = window.__NUXT__;
      data.nuxtData = safeValue(nuxt && nuxt.state ? nuxt.state : nuxt);
    }

    const paths = [];
    for (const key of ['jsonLd', 'nextData', 'nuxtData', 'tables', 'cards']) {
      collectPaths(data[key], key, paths, 0);
    }
    data.paths = paths;
    return data;
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message && message.type === 'GET_DATA') {
        sendResponse({ data: extract() });
      }
    });
  }

  globalThis.TrawlContent = { extract, collectPaths, detectCards };
})();
