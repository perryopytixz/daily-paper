import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from '../scripts/build.mjs';
import { validateConfig, validateDigest, prepareDigest, renderText, weekWindow } from '../scripts/content.mjs';

const config = JSON.parse(await fs.readFile(new URL('../site.config.json', import.meta.url), 'utf8'));
const example = JSON.parse(await fs.readFile(new URL('../examples/daily.example.json', import.meta.url), 'utf8'));
delete example.example;
const copy = () => structuredClone(example);

test('historical-reading provenance is optional boolean metadata', () => {
  const digest = copy();
  validateDigest(digest, digest.date, config);
  for (const value of ['true', 1, null, {}, []]) {
    digest.papers[0].historical_reading = value;
    assert.throws(() => validateDigest(digest, digest.date, config), /historical_reading/);
  }
  for (const value of [true, false]) {
    digest.papers[0].historical_reading = value;
    validateDigest(digest, digest.date, config);
  }
});

test('legacy plain summaries remain valid input without creating another web guide', () => {
  const digest = copy();
  digest.highlights = [];
  const paper = digest.papers[0];
  for (const value of ['', ' ', null, 3, {}]) {
    paper.plain_summary = value;
    assert.throws(() => validateDigest(digest, digest.date, config), /plain_summary/);
  }
  paper.plain_summary = '研究问题与新增进展。';
  validateDigest(digest, digest.date, config);
  digest.highlights = [{ arxiv_id: paper.arxiv_id, label: '常见研究方向', text: '另一份文案。' }];
  assert.throws(() => validateDigest(digest, digest.date, config), /must match highlight text/);
  digest.highlights[0].text = paper.plain_summary;
  validateDigest(digest, digest.date, config);
  delete paper.plain_summary;
  validateDigest(digest, digest.date, config);
  const prepared = prepareDigest(digest).papers.find(p => p.arxiv_id === paper.arxiv_id);
  assert.equal(prepared.html.plain_summary, undefined);
  assert.equal(prepared.html.summary, renderText(paper.summary, { paragraphs: true }));
});

test('full guides escape markup and legacy unused copy still rejects invalid math', () => {
  const digest = copy();
  digest.highlights = [];
  digest.papers[0].plain_summary = '<img src=x onerror=alert(1)> $x^2$';
  digest.papers[0].summary = '<img src=x onerror=alert(1)> $x^2$';
  const original = structuredClone(digest);
  const prepared = prepareDigest(validateDigest(digest, digest.date, config)).papers.find(p => p.arxiv_id === digest.papers[0].arxiv_id);
  const html = prepared.html.summary;
  assert.equal(prepared.html.plain_summary, undefined);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
  assert.match(html, /class="katex"/);
  assert.deepEqual(digest, original);
  digest.papers[0].plain_summary = '$\\notARealCommand$';
  assert.throws(() => prepareDigest(validateDigest(digest, digest.date, config)), /Undefined control sequence/);
});


test('guide paragraphs preserve math boundaries, escaping and non-guide fields', () => {
  const digest = copy();
  digest.papers[0].summary = '第一段引出模型：\n$$x+\n\n y$$\n公式后继续解释 <img src=x>。\n\n第二段说明进展。';
  const original = structuredClone(digest);
  const prepared = prepareDigest(digest).papers.find(p => p.arxiv_id === digest.papers[0].arxiv_id);
  assert.equal((prepared.html.summary.match(/<p>/g) || []).length, 2);
  assert.equal((prepared.html.summary.match(/<\/p>/g) || []).length, 2);
  assert.match(prepared.html.summary, /katex-display/);
  assert.match(prepared.html.summary, /<\/span>公式后继续解释/);
  const separate = renderText('前文\n$$x$$\n\n后段', { paragraphs: true });
  assert.ok(separate.endsWith('</p><p>后段</p>'));
  assert.doesNotMatch(separate, /前文\n/);
  assert.match(prepared.html.summary, /&lt;img src=x&gt;/);
  assert.ok(prepared.html.summary.endsWith('<p>第二段说明进展。</p>'));
  assert.equal(prepared.html.abstract, renderText(digest.papers[0].abstract));
  assert.equal(prepared.html.reason, renderText(digest.papers[0].reason));
  assert.deepEqual(digest, original);
});

test('three calendar weeks start on Monday and stop at today across year and leap boundaries', () => {
  for (const [today, first, count] of [
    ['2026-10-15', '2026-09-28', 18],
    ['2026-10-18', '2026-09-28', 21],
    ['2026-10-19', '2026-10-05', 15],
    ['2027-01-01', '2026-12-14', 19],
    ['2028-03-01', '2028-02-14', 17]
  ]) {
    const dates = weekWindow(today, 3);
    assert.equal(dates[0], today);
    assert.equal(dates.at(-1), first);
    assert.equal(dates.length, count);
    assert.equal(new Set(dates).size, count);
    for (let i = 1; i < dates.length; i++) assert.equal(Date.parse(dates[i - 1]) - Date.parse(dates[i]), 86400000);
  }
  assert.ok(weekWindow('2028-03-01', 3).includes('2028-02-29'));
  assert.throws(() => weekWindow('2026-02-30', 3));
  for (const weeks of [0, 9, 1.5, '3']) {
    assert.throws(() => weekWindow('2026-10-15', weeks), /display_weeks/);
    assert.throws(() => validateConfig({ ...config, display_weeks: weeks }), /display_weeks/);
  }
});
test('new directions require config only, and duplicate IDs are rejected', () => {
  const changed = structuredClone(config);
  changed.directions.push({ id: 'new-topic', name: 'New Optimization Topic' });
  validateConfig(changed);
  const digest = copy(); digest.papers[0].directions.push('new-topic');
  validateDigest(digest, digest.date, changed);
  assert.throws(() => validateDigest(digest, digest.date, config), /direction/);
  changed.directions.push({ id: 'new-topic', name: 'Another name' });
  assert.throws(() => validateConfig(changed), /Duplicate/);
});
test('duplicate paper, conflicting dates, unrecognized fields, and URL mismatches fail', () => {
  const duplicate = copy(); duplicate.papers.push(structuredClone(duplicate.papers[0]));
  assert.throws(() => validateDigest(duplicate, duplicate.date, config), /Duplicate paper/);
  const future = copy(); future.papers[0].updated = '2026-09-13';
  assert.throws(() => validateDigest(future, future.date, config), /dates/);
  const privateData = copy(); privateData.internal_notes = 'must not leak';
  assert.throws(() => validateDigest(privateData, privateData.date, config), /Unknown field/);
  const wrongURL = copy(); wrongURL.papers[0].arxiv_url = 'https://arxiv.org/abs/2609.00099';
  assert.throws(() => validateDigest(wrongURL, wrongURL.date, config), /URL/);
});
test('missing, empty and incomplete recommendation results cannot be confused', () => {
  const digest = copy(); digest.frontiers_status = 'no_matches';
  assert.throws(() => validateDigest(digest, digest.date, config), /Frontiers/);
  digest.papers = []; digest.highlights = []; validateDigest(digest, digest.date, config);
  digest.frontiers_status = 'incomplete';
  assert.throws(() => validateDigest(digest, digest.date, config), /complete/);
  digest.status = 'incomplete'; validateDigest(digest, digest.date, config);
});
test('highlights have no numeric cap but must be unique and reference recommended papers', () => {
  const legacy = copy(); delete legacy.highlights;
  validateDigest(legacy, legacy.date, config);
  const unknown = copy(); unknown.highlights[0].arxiv_id = '2609.99999';
  assert.throws(() => validateDigest(unknown, unknown.date, config), /not in this digest/);
  const duplicate = copy(); duplicate.highlights.push(structuredClone(duplicate.highlights[0]));
  assert.throws(() => validateDigest(duplicate, duplicate.date, config), /Duplicate highlight/);
  const expanded = copy();
  expanded.papers = Array.from({ length: 12 }, (_, index) => {
    const paper = structuredClone(example.papers[0]);
    paper.arxiv_id = `2609.${String(index + 1).padStart(5, '0')}`;
    paper.arxiv_url = `https://arxiv.org/abs/${paper.arxiv_id}v${paper.version}`;
    paper.order = index + 1;
    return paper;
  });
  expanded.frontiers_status = 'no_matches';
  const highlights = expanded.papers.map(paper => ({ arxiv_id: paper.arxiv_id, label: 'Highlight', text: 'Text' }));
  for (const count of [0, 3, 5, 6, 12]) {
    expanded.highlights = highlights.slice(0, count);
    validateDigest(expanded, expanded.date, config);
  }
});
test('text is escaped and invalid TeX fails before publication', () => {
  assert.equal(renderText('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.match(renderText('$\\nabla f(x)$'), /katex/);
  assert.match(renderText('$$x_{k+1}=x_k-\\alpha_k\\nabla f(x_k)$$'), /katex-display/);
  assert.throws(() => renderText('$\\notARealCommand{x}$'));
  assert.throws(() => renderText('An unclosed $x'));
  assert.equal(renderText('Cost \\$5'), 'Cost $5');
});

test('highlight types accept independent and dual selections but reject invalid values', () => {
  for (const types of [['field'], ['group'], ['group', 'field'], ['field', 'group']]) {
    const digest = copy(); digest.highlights[0].types = types;
    validateDigest(digest, digest.date, config);
  }
  const legacy = copy(); delete legacy.highlights[0].types;
  validateDigest(legacy, legacy.date, config);
  for (const types of [[], ['group', 'group'], ['other'], 'group', null]) {
    const digest = copy(); digest.highlights[0].types = types;
    assert.throws(() => validateDigest(digest, digest.date, config), /highlight types/);
  }
});

async function workspace(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'daily-paper-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'content'));
  await fs.writeFile(path.join(root, 'site.config.json'), JSON.stringify(config));
  return root;
}
test('build keeps archive source, excludes expired content and removes stale output', async t => {
  const root = await workspace(t);
  await fs.writeFile(path.join(root, 'content/2026-09-12.json'), JSON.stringify(copy()));
  const window = weekWindow('2026-09-12', config.display_weeks);
  const expired = new Date(Date.parse(window.at(-1)) - 86400000).toISOString().slice(0, 10);
  await fs.writeFile(path.join(root, 'content', `${expired}.json`), 'Expired files are not even parsed');
  await fs.mkdir(path.join(root, 'dist'));
  await fs.writeFile(path.join(root, 'dist/stale.html'), 'old page');
  const result = await build({ root, today: '2026-09-12' });
  assert.equal(result.digestCount, 1);
  await assert.rejects(fs.stat(path.join(root, 'dist/stale.html')), { code: 'ENOENT' });
  assert.match(await fs.readFile(path.join(root, 'content', `${expired}.json`), 'utf8'), /Expired/);
  const html = await fs.readFile(path.join(root, 'dist/index.html'), 'utf8');
  assert.deepEqual(result.dates, window);
  assert.match(html, /href="assets\/style\.css\?v=[a-f0-9]{12}"/);
  assert.match(html, /src="assets\/app\.js\?v=[a-f0-9]{12}"/);
  assert.doesNotMatch(html, /as="font"/);
  await assert.rejects(fs.stat(path.join(root, 'dist/assets/fonts')), { code: 'ENOENT' });
  assert.ok((await fs.readdir(path.join(root, 'dist/assets/katex/fonts'))).some(name => name.endsWith('.woff2')));
  assert.ok(!html.includes(expired));
  const afterWindow = new Date(Date.parse('2026-09-12') + config.display_weeks * 7 * 86400000).toISOString().slice(0, 10);
  await build({ root, today: afterWindow });
  assert.ok(!(await fs.readFile(path.join(root, 'dist/index.html'), 'utf8')).includes('Delay-adaptive'));
});
test('failed validation preserves the last successful output; fixing permits retry', async t => {
  const root = await workspace(t);
  const filename = path.join(root, 'content/2026-09-12.json');
  await fs.writeFile(filename, JSON.stringify(copy()));
  await build({ root, today: '2026-09-12' });
  const before = await fs.readFile(path.join(root, 'dist/index.html'), 'utf8');
  const broken = copy(); broken.papers[0].summary = '$\\notARealCommand$';
  await fs.writeFile(filename, JSON.stringify(broken));
  await assert.rejects(build({ root, today: '2026-09-12' }), /2026-09-12.json/);
  assert.equal(await fs.readFile(path.join(root, 'dist/index.html'), 'utf8'), before);
  broken.papers[0].summary = 'Corrected summary';
  await fs.writeFile(filename, JSON.stringify(broken));
  await build({ root, today: '2026-09-12' });
  assert.match(await fs.readFile(path.join(root, 'dist/index.html'), 'utf8'), /Corrected summary/);
});
test('repeat recommendations in the window require a newer version and update note', async t => {
  const root = await workspace(t);
  const first = copy();
  await fs.writeFile(path.join(root, 'content/2026-09-12.json'), JSON.stringify(first));
  const next = copy(); next.date = '2026-09-13'; next.highlights = []; next.papers = [next.papers[1]];
  await fs.writeFile(path.join(root, 'content/2026-09-13.json'), JSON.stringify(next));
  await assert.rejects(build({ root, today: next.date }), /newer version/);
  next.papers[0].version = 2;
  next.papers[0].arxiv_url = `https://arxiv.org/abs/${next.papers[0].arxiv_id}v2`;
  next.papers[0].update_note = 'A substantive change verified in the paper';
  await fs.writeFile(path.join(root, 'content/2026-09-13.json'), JSON.stringify(next));
  await build({ root, today: next.date });
});
