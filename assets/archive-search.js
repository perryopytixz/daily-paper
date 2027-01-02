import { escapeHTML as escape, formatText } from './text.js';

const pageSize = 20;
const normalize = text => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

export function searchable(row) {
  const id = `${row.arxiv_id}v${row.version}`;
  const text = normalize([row.title, ...row.authors, 'arXiv:' + id, row.date, ...row.directions, row.summary].join(' '));
  return { ...row, id, text };
}

export function search(rows, query) {
  const terms = [...new Set(normalize(query).split(' ').filter(Boolean))];
  const matches = rows.filter(row => terms.every(term => row.text.includes(term)));
  const counts = new Map();
  for (const row of matches) {
    const month = row.date.slice(0, 7);
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  return { terms, matches, counts };
}

// Keep complete formulas together when trimming a guide to a search hit.
const formula = /(\$\$[\s\S]+?\$\$|(?<!\\)\$(?:\\\$|[^$])+\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\])/g;
function excerpt(text, pattern) {
  const guide = text.replace(/\s+/g, ' ');
  const hit = guide.search(pattern);
  if (hit < 0) return '';
  const previous = guide.lastIndexOf('。', hit) + 1;
  let start = hit - previous < 60 ? previous : hit - 32;
  const next = guide.indexOf('。', hit);
  let end = next >= 0 && next - start < 130 ? next + 1 : start + 110;
  for (const match of guide.matchAll(formula)) {
    const after = match.index + match[0].length;
    if (match.index < start && start < after) start = match.index;
    if (match.index < end && end < after) end = after;
  }
  return (start && start !== previous ? '…' : '') + guide.slice(start, end).trim()
    + (end < guide.length && end !== next + 1 ? '…' : '');
}

export function resultMarkup(rows, terms, links) {
  const literal = terms.map(term => term.replace(/[$^.*+?()[\]{}|\\]/g, '\\$&'));
  const pattern = new RegExp('(' + literal.join('|') + ')', 'iu');
  const mark = value => value.split(pattern).map((part, i) =>
    i % 2 ? `<mark>${escape(part)}</mark>` : escape(part)).join('');
  const rich = value => value.split(formula).map((part, i) =>
    i % 2 ? `<span class="dp-equation">${escape(part)}</span>` : mark(part)).join('');
  return rows.map(row => {
    const href = links.get(row.date) + '&paper=' + encodeURIComponent(row.arxiv_id);
    const snippet = excerpt(row.summary, pattern);
    return `<article class="dp-match">
      <div class="dp-match-meta"><time datetime="${escape(row.date)}">${escape(row.date)}</time><span>arXiv:${mark(row.id)}</span><span>${mark(row.directions.join(' · '))}</span></div>
      <h3><a href="${escape(href)}">${rich(row.title)}</a></h3>
      <p class="dp-authors">${mark(row.authors.join(', '))}</p>
      ${snippet ? `<p class="dp-excerpt" lang="zh-CN">${rich(snippet)}</p>` : ''}
    </article>`;
  }).join('');
}

// Only result pages with TeX need the local math renderer.
async function typeset(results) {
  const equations = results.querySelectorAll('.dp-equation');
  if (!equations.length) return;
  if (!document.querySelector('link[href$="katex.min.css"]')) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = '../assets/katex/katex.min.css';
    document.head.append(css);
  }
  try {
    await import('./katex/katex.min.js');
    for (const node of equations) {
      if (node.isConnected) node.innerHTML = formatText(window.katex, node.textContent);
    }
  } catch {
    // The original escaped TeX stays readable if the optional renderer is offline.
  }
}

function mount() {
  const get = selector => document.querySelector(selector);
  const field = get('.dp-search'), input = get('#dp-search-input'), clear = get('.dp-search-clear');
  const months = get('#dp-months'), nav = get('.dp-month-nav'), filters = get('.dp-search-months');
  const panel = get('.dp-archive-results'), results = get('#dp-matches'), more = get('.dp-more');
  const status = get('#dp-match-count'), order = get('.dp-archive-results .dp-summary-line span');
  // Use the calendar's links so recent days, older issues and editions route identically.
  const links = new Map([...months.querySelectorAll('time')].map(t => [t.dateTime, t.parentElement.getAttribute('href')]));
  const labels = new Map([...nav.querySelectorAll('a')].map(a => [a.hash.slice(3), a.textContent]));
  let loading, generation = 0, month = '', limit = pageSize, found;

  function save() {
    const params = new URLSearchParams();
    if (input.value.trim()) params.set('q', input.value.trim());
    if (month) params.set('month', month);
    if (limit > pageSize) params.set('limit', limit);
    history.replaceState(null, '', params.size ? '#' + params : location.pathname + location.search);
  }
  function display() {
    const { terms, matches, counts } = found;
    if (!counts.has(month)) month = '';
    const rows = month ? matches.filter(row => row.date.startsWith(month)) : matches;
    const button = (key, name, n) => `<button type="button" data-month="${escape(key)}" aria-pressed="${key === month}">${escape(name)}<small>${n}</small></button>`;
    filters.hidden = !matches.length;
    filters.innerHTML = button('', 'All dates', matches.length)
      + [...counts].map(([key, n]) => button(key, labels.get(key), n)).join('');
    status.textContent = rows.length ? `${rows.length} ${rows.length === 1 ? 'paper' : 'papers'}${month ? ' · ' + labels.get(month) : ''}` : 'No matching papers';
    order.textContent = rows.length > 1 ? 'Newest first' : '';
    results.innerHTML = rows.length ? resultMarkup(rows.slice(0, limit), terms, links)
      : '<p class="dp-meta">Try a shorter keyword or clear the search to browse by date.</p>';
    typeset(results);
    const active = filters.querySelector('[aria-pressed=true]');
    if (active && filters.scrollWidth > filters.clientWidth) {
      filters.scrollLeft += active.getBoundingClientRect().left - filters.getBoundingClientRect().left
        - (filters.clientWidth - active.offsetWidth) / 2;
    }
    more.hidden = limit >= rows.length;
  }
  async function update() {
    const current = ++generation;
    const query = input.value.trim();
    months.hidden = nav.hidden = Boolean(query);
    clear.hidden = panel.hidden = !query;
    filters.hidden = more.hidden = true;
    if (!query) return;
    if (!found) status.textContent = 'Searching…';
    loading ??= fetch(field.dataset.index).then(async response => {
      if (!response.ok) throw new Error('Search unavailable');
      const rows = await response.json();
      if (rows.some(row => !links.has(row.date))) throw new Error('Unexpected issue date');
      return rows.map(searchable);
    });
    let rows;
    try { rows = await loading; }
    catch {
      loading = null;
      if (current !== generation) return;
      status.textContent = 'Could not load the search index';
      results.innerHTML = '<button class="dp-more" type="button">Try again</button>';
      results.querySelector('button').onclick = update;
      return;
    }
    if (current !== generation) return;
    found = search(rows, query);
    display();
  }
  function edit() {
    month = '';
    limit = pageSize;
    save();
    update();
  }
  function restore() {
    const params = new URLSearchParams(location.hash.slice(1));
    input.value = (params.get('q') || '').slice(0, input.maxLength);
    month = params.get('month') || '';
    const size = Number(params.get('limit'));
    limit = Number.isSafeInteger(size) && size >= pageSize ? size : pageSize;
    update();
  }
  field.hidden = false;
  input.addEventListener('input', event => { if (!event.isComposing) edit(); });
  input.addEventListener('compositionend', edit);
  clear.addEventListener('click', () => { input.value = ''; edit(); input.focus(); });
  filters.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    month = button.dataset.month;
    limit = pageSize;
    display();
    save();
    filters.querySelector('[aria-pressed=true]').focus({ preventScroll: true });
  });
  more.addEventListener('click', () => {
    const start = limit;
    limit += pageSize;
    display();
    save();
    results.children[start].querySelector('a').focus({ preventScroll: true });
  });
  window.addEventListener('hashchange', restore);
  restore();
}

if (typeof document !== 'undefined') mount();
