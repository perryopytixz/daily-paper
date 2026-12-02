import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { prepareDigest, weekWindow } from '../scripts/content.mjs';

const source = await fs.readFile(new URL('../site/app.js', import.meta.url), 'utf8');
const config = JSON.parse(await fs.readFile(new URL('../site.config.json', import.meta.url), 'utf8'));
const example = JSON.parse(await fs.readFile(new URL('../examples/daily.example.json', import.meta.url), 'utf8'));

function fixture() {
  const digest = structuredClone(example);
  delete digest.example;
  digest.papers = [4, 2, 5, 1, 3].map(order => ({
    ...structuredClone(example.papers[0]),
    arxiv_id: `2609.0000${order}`,
    order,
    directions: [order === 3 ? 'optimization-frontiers' : config.directions[1].id]
  }));
  digest.highlights = [5, 3].map(order => ({ arxiv_id: `2609.0000${order}`, label: 'Highlight', text: 'Important result' }));
  return digest;
}

// Exercise the actual app renderer with only the DOM surfaces it uses.
function mountPage(digest, hash = '', { digests = [digest], dates = digests.map(item => item.date), demo = false, origin = 'http://127.0.0.1:8772', pathname = '/' } = {}) {
  const elements = new Map();
  const rootEvents = new Map(), windowEvents = new Map();
  const location = { hash, origin, pathname };
  const scripts = [], images = [], timers = new Map();
  const root = {
    querySelector(selector) {
      if (!elements.has(selector)) {
        const events = new Map();
        const element = { innerHTML: '', hidden: true, textContent: '', value: '', events, addEventListener(type, handler) { events.set(type, handler); }, focus() {} };
        if (selector === '.dp-visit-badge') Object.defineProperty(element, 'src', {
          get() { return this.imageSource; },
          set(value) { this.imageSource = value; images.push(value); }
        });
        elements.set(selector, element);
      }
      return elements.get(selector);
    },
    addEventListener(type, handler) { rootEvents.set(type, handler); },
    contains() { return true; }
  };
  const payload = { config, dates, digests, demo };
  const window = {
    addEventListener(type, handler) { windowEvents.set(type, handler); }
  };
  const document = {
    head: { appendChild(script) { scripts.push(script); } },
    createElement() { return { remove() { this.removed = true; } }; },
    getElementById(id) {
      if (id === 'dp-design') return root;
      if (id === 'daily-paper-data') return { textContent: JSON.stringify(payload) };
      return null;
    }
  };
  vm.runInNewContext(source, {
    document, location,
    history: { replaceState(_state, _title, url) { location.hash = url; } },
    window,
    setTimeout(handler) { const id = timers.size + 1; timers.set(id, handler); return id; },
    clearTimeout(id) { timers.delete(id); },
    URLSearchParams, Intl
  });
  return {
    get html() { return root.querySelector('#dp-results').innerHTML; },
    element(selector) { return root.querySelector(selector); },
    location, scripts, images, timers,
    badgeLoaded() { root.querySelector('.dp-visit-badge').onload(); },
    badgeFailed() { root.querySelector('.dp-visit-badge').onerror(); },
    counterTimeout() { for (const handler of [...timers.values()]) handler(); },
    click(dataset, disabled = false) { rootEvents.get('click')({ target: { closest: () => ({ dataset, disabled }) } }); },
    navigate(hash) { location.hash = hash; windowEvents.get('hashchange')(); },
    input(value, composing = false) { const field = root.querySelector('#dp-search-input'); field.value = value; field.events.get('input')({ target: field, isComposing: composing }); },
    finishComposition() { const field = root.querySelector('#dp-search-input'); field.events.get('compositionend')({ target: field }); }
  };
}
const page = (digest, hash = '') => mountPage(digest, hash).html;
const paperIds = html => [...html.matchAll(/<article class="dp-paper" id="paper-([^"]+)"/g)].map(match => match[1]);
const numbers = html => [...html.matchAll(/class="dp-number">(\d+)</g)].map(match => match[1]);

function searchFixture(options = {}) {
  const latest = fixture(), older = fixture();
  older.date = '2026-09-11';
  latest.papers = [latest.papers[0]]; latest.highlights = [];
  older.papers = [older.papers[0]]; older.highlights = [];
  latest.papers[0].title = older.papers[0].title = 'BFGS with Gradient Tracking';
  latest.papers[0].version = 2;
  latest.papers[0].authors = ['Ada Lovelace']; older.papers[0].authors = ['Grace Hopper'];
  latest.papers[0].summary = '曲率信息与梯度跟踪'; older.papers[0].summary = '曲率信息与随机优化';
  older.papers[0].directions = ['distributed'];
  return mountPage(prepareDigest(latest), '', { digests: [prepareDigest(latest), prepareDigest(older)], dates: [latest.date, older.date], ...options });
}

test('search spans loaded dates and matches normalized title, author, versioned ID and Chinese guide', () => {
  const mounted = searchFixture();
  mounted.input('ＢＦＧＳ');
  assert.equal(paperIds(mounted.html).length, 2);
  assert.equal(new Set(paperIds(mounted.html)).size, 2);
  assert.match(mounted.html, /September 11, 2026/);
  mounted.input('ada tracking'); assert.equal(paperIds(mounted.html).length, 1);
  mounted.input('2609.00004v1'); assert.equal(paperIds(mounted.html).length, 1);
  assert.match(mounted.html, /paper-2609-00004-2026-09-11/);
  mounted.input('随机优化'); assert.match(mounted.html, /paper-2609-00004-2026-09-11/);
});

test('search preserves direction filters including zero matches, and clearing restores the selected day', () => {
  const mounted = searchFixture();
  mounted.input('BFGS'); mounted.click({ direction: 'distributed' });
  assert.equal(paperIds(mounted.html).length, 1);
  mounted.input('Lovelace'); assert.match(mounted.html, /No matching papers/);
  assert.match(mounted.location.hash, /direction=distributed/);
  mounted.click({ clearSearch: '' });
  assert.equal(mounted.element('#dp-search-input').value, '');
  assert.doesNotMatch(mounted.location.hash, /[?&]q=/);
  assert.equal(mounted.element('#dp-date-title').textContent, 'September 12, 2026');
});

test('search URL navigation, Chinese composition and date selection work without extra counter requests', () => {
  const mounted = searchFixture({ origin: 'https://perryopytixz.github.io', pathname: '/daily-paper/' });
  mounted.input('曲', true); assert.equal(mounted.element('#dp-date-title').textContent, 'September 12, 2026');
  mounted.finishComposition(); assert.equal(mounted.element('#dp-date-title').textContent, 'Search results');
  mounted.navigate('#date=2026-09-12&q=hopper'); assert.equal(paperIds(mounted.html).length, 1);
  assert.equal(mounted.element('#dp-search-input').value, 'hopper');
  mounted.click({ date: '2026-09-11' });
  assert.equal(mounted.element('#dp-date-title').textContent, 'September 11, 2026');
  assert.equal(mounted.element('#dp-search-input').value, '');
  mounted.input('<img onerror=alert(1)>'); assert.match(mounted.html, /No matching papers/);
  assert.doesNotMatch(mounted.html, /<img onerror/); assert.equal(mounted.images.length, 1);
});

test('highlight papers come first, each group retains reading order and input is unchanged', () => {
  const digest = fixture();
  const original = structuredClone(digest);
  const prepared = prepareDigest(digest);
  assert.deepEqual(prepared.papers.map(p => p.order), [3, 5, 1, 2, 4]);
  assert.deepEqual(digest, original);
  const html = page(prepared);
  assert.deepEqual(paperIds(html), ['2609-00003', '2609-00005', '2609-00001', '2609-00002', '2609-00004']);
  assert.deepEqual(numbers(html), ['01', '02', '03', '04', '05']);
  const cards = html.match(/<article\b[\s\S]*?<\/article>/g);
  assert.deepEqual(cards.map(card => card.includes('dp-tag-highlight')), [true, true, false, false, false]);
  assert.doesNotMatch(html, /dp-highlights|dp-highlight-grid/);
});

test('direction filtering keeps highlights first and numbers the visible list consecutively', () => {
  const prepared = prepareDigest(fixture());
  const html = page(prepared, `#direction=${config.directions[1].id}`);
  assert.deepEqual(paperIds(html), ['2609-00005', '2609-00001', '2609-00002', '2609-00004']);
  assert.deepEqual(numbers(html), ['01', '02', '03', '04']);
  assert.equal((html.match(/dp-tag-highlight/g) || []).length, 1);
});

test('empty and absent highlights preserve the ordinary list without badges', () => {
  for (const legacy of [false, true]) {
    const digest = fixture();
    if (legacy) delete digest.highlights;
    else digest.highlights = [];
    const prepared = prepareDigest(digest);
    assert.deepEqual(prepared.papers.map(p => p.order), [1, 2, 3, 4, 5]);
    assert.doesNotMatch(page(prepared), /dp-tag-highlight|dp-highlights/);
  }
});

test('all papers can be highlighted without duplicate entries or a count cap', () => {
  const digest = fixture();
  digest.highlights = digest.papers.map(p => ({ arxiv_id: p.arxiv_id, label: 'Highlight', text: 'Important result' }));
  const html = page(prepareDigest(digest));
  assert.equal(paperIds(html).length, digest.papers.length);
  assert.equal(new Set(paperIds(html)).size, digest.papers.length);
  assert.equal((html.match(/dp-tag-highlight/g) || []).length, digest.papers.length);
});

test('mixed highlight types share one section in reading order; dual types appear once', () => {
  const digest = fixture();
  digest.highlights = [
    { arxiv_id: '2609.00004', label: 'Both', text: 'Shared result', types: ['field', 'group'] },
    { arxiv_id: '2609.00003', label: 'Field', text: 'Field result', types: ['field'] },
    { arxiv_id: '2609.00001', label: 'Group', text: 'Group result', types: ['group'] }
  ];
  const original = structuredClone(digest);
  const prepared = prepareDigest(digest);
  assert.deepEqual(prepared.papers.map(paper => paper.order), [1, 3, 4, 2, 5]);
  assert.deepEqual(digest, original);
  const html = page(prepared);
  assert.deepEqual(paperIds(html), ['2609-00001', '2609-00003', '2609-00004', '2609-00002', '2609-00005']);
  assert.deepEqual(numbers(html), ['01', '02', '03', '04', '05']);
  const headings = [...html.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map(match => match[1]);
  assert.deepEqual(headings, ['亮点论文', '剩余推荐']);
  const cards = html.match(/<article\b[\s\S]*?<\/article>/g);
  assert.match(cards[0], /dp-highlight-group/);
  assert.doesNotMatch(cards[0], /dp-highlight-field/);
  assert.match(cards[1], /dp-highlight-field/);
  assert.doesNotMatch(cards[1], /dp-highlight-group/);
  assert.match(cards[2], /dp-highlight-field/);
  assert.match(cards[2], /dp-highlight-group/);
  assert.doesNotMatch(cards[3] + cards[4], /dp-tag-highlight/);
  assert.equal(new Set(paperIds(html)).size, digest.papers.length);

  const filtered = page(prepared, `#direction=${config.directions[1].id}`);
  assert.deepEqual(paperIds(filtered), ['2609-00001', '2609-00004', '2609-00002', '2609-00005']);
  assert.deepEqual(numbers(filtered), ['01', '02', '03', '04']);
  assert.deepEqual([...filtered.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map(match => match[1]), ['亮点论文', '剩余推荐']);
  const fieldOnly = page(prepared, '#direction=optimization-frontiers');
  assert.deepEqual(paperIds(fieldOnly), ['2609-00003']);
  assert.match(fieldOnly, /<h2[^>]*>亮点论文<\/h2>/);
  assert.doesNotMatch(fieldOnly, /课题组相关亮点|剩余推荐/);
});

test('group-only highlights work and empty sections are omitted', () => {
  const digest = fixture();
  digest.highlights = digest.papers.map(paper => ({ arxiv_id: paper.arxiv_id, label: 'Group', text: 'Result', types: ['group'] }));
  const html = page(prepareDigest(digest));
  assert.match(html, /课题组相关亮点/);
  assert.doesNotMatch(html, /前沿亮点|剩余推荐/);
  assert.equal(new Set(paperIds(html)).size, digest.papers.length);
});

test('full Chinese guides are visible and only the original abstract uses a disclosure', () => {
  const prepared = prepareDigest(fixture());
  const html = page(prepared);
  for (const card of html.match(/<article\b[\s\S]*?<\/article>/g)) {
    const paper = prepared.papers.find(paper => card.includes(`id="paper-${paper.arxiv_id.replace('.', '-')}"`));
    assert.match(card, /<span class="dp-guide-label">导读<\/span>/);
    assert.doesNotMatch(card, /<details class="dp-guide"/);
    assert.ok(card.includes(paper.html.summary));
    assert.ok(card.includes(paper.html.reason));
    assert.doesNotMatch(card.slice(0, card.indexOf('class="dp-reason"')), /<details| hidden/);
    assert.ok(card.indexOf('class="dp-abstract"') < card.indexOf('class="dp-reason"'));
    assert.ok(card.indexOf('class="dp-reason"') < card.indexOf('class="dp-original"'));
    assert.match(card, /<details class="dp-original"><summary>Abstract<\/summary>/);
  }
});

test('historical reading badges follow explicit provenance, independently of age, direction and highlight type', () => {
  const digest = fixture();
  for (const paper of digest.papers) paper.submitted = '2010-01-01';
  for (const order of [4, 5]) digest.papers.find(paper => paper.order === order).historical_reading = true;
  const original = structuredClone(digest);
  const app = mountPage(prepareDigest(digest));
  const check = (html, expected) => {
    assert.equal((html.match(/class="dp-tag dp-tag-history"/g) || []).length, expected);
    for (const card of html.match(/<article\b[\s\S]*?<\/article>/g)) {
      assert.equal(card.includes('历史补读'), /paper-2609-0000[45]"/.test(card));
    }
  };
  check(app.html, 2);
  assert.deepEqual(paperIds(app.html), ['2609-00003', '2609-00005', '2609-00001', '2609-00002', '2609-00004']);
  app.click({ direction: config.directions[1].id });
  check(app.html, 2);
  app.click({ direction: 'optimization-frontiers' });
  check(app.html, 0);
  assert.deepEqual(digest, original);
});

test('legacy plain summaries and highlight copy never replace or duplicate full guides', () => {
  const digest = fixture();
  digest.papers.find(paper => paper.order === 1).plain_summary = '先说明研究问题，再说明取得的进展。';
  const original = structuredClone(digest);
  const app = mountPage(prepareDigest(digest));
  const checkCards = html => {
    for (const card of html.match(/<article\b[\s\S]*?<\/article>/g)) {
      assert.doesNotMatch(card, /dp-plain-summary|研究概览|先说明研究问题|Important result/);
      const paper = digest.papers.find(paper => card.includes(`id="paper-${paper.arxiv_id.replace('.', '-')}"`));
      assert.ok(card.includes(prepareDigest(digest).papers.find(p => p.arxiv_id === paper.arxiv_id).html.summary));
      assert.equal((card.match(/class="dp-abstract"/g) || []).length, 1);
      assert.doesNotMatch(card.slice(0, card.indexOf('class="dp-reason"')), /<details| hidden/);
    }
  };
  checkCards(app.html);
  app.click({ direction: config.directions[1].id });
  checkCards(app.html);
  assert.deepEqual(paperIds(app.html), ['2609-00005', '2609-00001', '2609-00002', '2609-00004']);
  assert.deepEqual(digest, original);
});

test('legacy papers without highlight copy still display full guides', () => {
  const digest = fixture();
  delete digest.highlights;
  const html = page(prepareDigest(digest));
  assert.doesNotMatch(html, /dp-plain-summary|研究概览/);
  assert.equal((html.match(/class="dp-abstract"/g) || []).length, digest.papers.length);
  assert.equal((html.match(/<details/g) || []).length, digest.papers.length);
  assert.equal((html.match(/<details class="dp-original">/g) || []).length, digest.papers.length);
});

test('paper lists have no separate directory before or after filtering', () => {
  const digest = prepareDigest(fixture());
  for (const hash of ['', `#direction=${config.directions[1].id}`]) {
    const html = page(digest, hash);
    assert.doesNotMatch(html, /dp-toc|data-paper=|当天论文目录/);
    assert.equal(paperIds(html).length, hash ? 4 : 5);
  }
});

test('date and direction changes still refresh the paper list', () => {
  const digest = prepareDigest(fixture());
  const empty = { date: '2026-09-11', status: 'complete', frontiers_status: 'no_matches', papers: [] };
  const app = mountPage(digest, '', { digests: [digest, empty], dates: [digest.date, empty.date, '2026-09-10'] });
  app.click({ direction: 'optimization-frontiers' });
  assert.deepEqual(paperIds(app.html), ['2609-00003']);
  assert.equal(app.location.hash, `#date=${digest.date}&direction=optimization-frontiers`);
  app.click({ date: empty.date });
  assert.deepEqual(paperIds(app.html), []);
  app.navigate('#date=2026-09-10'); // Missing digest.
  assert.deepEqual(paperIds(app.html), []);
  app.navigate('#date=2020-01-01'); // Expired date.
  assert.deepEqual(paperIds(app.html), []);
  app.navigate(`#date=${digest.date}`);
  assert.equal(paperIds(app.html).length, digest.papers.length);
});


const datesInStrip = app => [...app.element('.dp-datebar').innerHTML.matchAll(/data-date="([^"]+)"/g)].map(match => match[1]);
const weeksInTabs = app => [...app.element('.dp-week-tabs').innerHTML.matchAll(/data-week="([^"]+)"/g)].map(match => match[1]);
const selectedDate = app => new URLSearchParams(app.location.hash.slice(1)).get('date');

test('three week buttons reach every date once, with a Monday–Sunday row and disabled future days', () => {
  const dates = weekWindow('2026-10-15', 3);
  const digest = prepareDigest(fixture());
  digest.date = dates[0];
  const app = mountPage(digest, '', { dates });
  const weeks = weeksInTabs(app);
  assert.deepEqual(weeks, ['2026-09-28', '2026-10-05', '2026-10-12']);
  assert.match(app.element('.dp-week-tabs').innerHTML, /2 weeks ago.*Last week.*This week/);
  assert.deepEqual(datesInStrip(app), ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18']);
  assert.equal(app.element('[data-week-step="-1"]').disabled, true);
  assert.equal((app.element('.dp-datebar').innerHTML.match(/ disabled/g) || []).length, 3);
  const reachable = [];
  for (const week of weeks) {
    app.click({ week });
    const row = datesInStrip(app);
    assert.equal(row.length, 7);
    for (const date of row.filter(date => dates.includes(date))) {
      app.click({ date });
      assert.equal(selectedDate(app), date);
      reachable.push(date);
    }
  }
  assert.deepEqual(reachable.sort(), [...dates].sort());
  app.click({ week: weeks[0] });
  assert.equal(app.element('[data-week-step="1"]').disabled, true);
  const before = app.location.hash;
  app.click({ weekStep: '1' });
  app.click({ date: '2026-10-16' });
  app.click({ date: '2026-10-18' }, true);
  assert.equal(app.location.hash, before);
});

test('week changes preserve weekday, clamp future selection, and keep shareable direction filters', () => {
  const dates = weekWindow('2026-10-15', 3);
  const digests = dates.map(date => ({ ...prepareDigest(fixture()), date }));
  const app = mountPage(digests[0], '#date=2026-10-04&direction=optimization-frontiers', { dates, digests });
  assert.match(app.element('.dp-week-tabs').innerHTML, /data-week="2026-09-28"[^>]*aria-pressed="true"/);
  app.click({ weekStep: '-1' });
  assert.equal(selectedDate(app), '2026-10-11');
  assert.equal(paperIds(app.html).length, 1);
  app.click({ weekStep: '-1' });
  assert.equal(app.location.hash, '#date=2026-10-15&direction=optimization-frontiers');
  app.navigate('#date=2026-09-28');
  assert.match(app.element('.dp-datebar').innerHTML, /data-date="2026-09-28"[^>]*aria-pressed="true"/);
  app.navigate('#date=2026-09-27');
  assert.match(app.html, /outside the current reading window/);
  app.click({ week: '2026-10-05' });
  assert.equal(selectedDate(app), '2026-10-08');
  assert.equal(paperIds(app.html).length, digests[0].papers.length);
});

test('calendar navigation handles year changes and leap day without extra weeks', () => {
  for (const [today, expected] of [
    ['2027-01-01', ['2026-12-14', '2026-12-21', '2026-12-28']],
    ['2028-03-01', ['2028-02-14', '2028-02-21', '2028-02-28']]
  ]) {
    const dates = weekWindow(today, 3);
    const digest = { ...prepareDigest(fixture()), date: today };
    const app = mountPage(digest, '', { dates });
    assert.deepEqual(weeksInTabs(app), expected);
    assert.equal(datesInStrip(app).length, 7);
    if (today === '2028-03-01') assert.ok(datesInStrip(app).includes('2028-02-29'));
  }
});


const published = { origin: 'https://perryopytixz.github.io', pathname: '/daily-paper/' };
test('production loads one project badge, preserves the migrated total, and never injects counter scripts', () => {
  const digest = fixture();
  const app = mountPage(prepareDigest(digest), '', published);
  assert.equal(app.scripts.length, 0);
  assert.equal(app.images.length, 1);
  const url = new URL(app.images[0]);
  assert.equal(url.origin, 'https://hits.sh');
  assert.equal(url.pathname, '/perryopytixz.github.io/daily-paper.svg');
  assert.equal(url.searchParams.get('view'), 'total');
  assert.equal(url.searchParams.get('extraCount'), '16');
  assert.equal(url.searchParams.get('label'), '累计访问');
  assert.equal(url.searchParams.get('color'), 'transparent');
  assert.equal(url.searchParams.get('labelColor'), 'transparent');
  assert.equal(app.element('.dp-visit-counter').hidden, false);
  assert.equal(app.element('.dp-visit-status').textContent, '读取中…');
  assert.equal(app.element('.dp-visit-badge').hidden, true);
  app.badgeLoaded();
  assert.equal(app.element('.dp-visit-badge').hidden, false);
  assert.equal(app.element('.dp-visit-fallback').hidden, true);
  assert.equal(app.timers.size, 0);
  app.click({ direction: 'optimization-frontiers' });
  app.navigate(`#date=${digest.date}`);
  assert.equal(app.images.length, 1);
  assert.match(app.element('.dp-footer-range').textContent, /2026/);
});

test('local, demo, and unrelated projects never load the live counter badge', () => {
  const digest = prepareDigest(fixture());
  for (const options of [{}, { ...published, demo: true }, { ...published, origin: 'https://example.org' }, { ...published, pathname: '/another-project/' }]) {
    const app = mountPage(digest, '', options);
    assert.equal(app.images.length, 0);
    assert.equal(app.scripts.length, 0);
    assert.equal(app.element('.dp-visit-counter').hidden, true);
    assert.ok(app.html.includes('<article'));
  }
});

test('badge errors and timeouts show an explicit status; a late successful image can recover without another request', () => {
  const digest = prepareDigest(fixture());
  for (const mode of ['error', 'timeout']) {
    const app = mountPage(digest, '', published);
    if (mode === 'error') app.badgeFailed();
    else app.counterTimeout();
    assert.equal(app.element('.dp-visit-counter').hidden, false);
    assert.equal(app.element('.dp-visit-fallback').hidden, false);
    assert.equal(app.element('.dp-visit-status').textContent, '暂不可用');
    assert.equal(app.element('.dp-visit-badge').hidden, true);
    assert.equal(app.timers.size, 0);
    assert.equal(app.images.length, 1);
    assert.ok(app.html.includes('<article'));
    if (mode === 'timeout') {
      app.badgeLoaded();
      assert.equal(app.element('.dp-visit-badge').hidden, false);
      assert.equal(app.element('.dp-visit-fallback').hidden, true);
      assert.equal(app.images.length, 1);
    }
  }
});

test('all digest dates share the same cumulative badge and migration baseline', () => {
  const current = prepareDigest(fixture());
  const previous = { ...structuredClone(current), date: new Date(Date.parse(current.date) - 86400000).toISOString().slice(0, 10) };
  const app = mountPage(current, '', { ...published, digests: [current, previous] });
  const source = app.images[0];
  app.badgeLoaded();
  app.navigate(`#date=${previous.date}`);
  assert.equal(app.element('.dp-visit-badge').src, source);
  assert.equal(app.element('.dp-visit-badge').hidden, false);
  app.navigate(`#date=${current.date}`);
  assert.equal(app.element('.dp-visit-badge').src, source);
  assert.equal(app.images.length, 1);
});
