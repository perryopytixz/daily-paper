(async () => {
  'use strict';
  const root = document.getElementById('dp-design');
  const { config, dates, digests, solverDigests, demo, archive, archived, recentStart } = JSON.parse(document.getElementById('daily-paper-data').textContent);
  const archiveURL = date => date >= recentStart ? '../' : `read.html?date=${date}`;
  if (archived && !dates.length) {
    const params = new URLSearchParams(location.hash.slice(1));
    const date = params.get('date') || new URLSearchParams(location.search).get('date');
    const solvers = params.get('edition') === 'solvers';
    const index = solvers ? 'solvers.html' : 'index.html';
    root.querySelector('.dp-archive').href = index;
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !(archive.paper.includes(date) || archive.solvers.includes(date))) {
      location.replace(index);
      return;
    }
    if (date >= recentStart) {
      params.set('date', date);
      location.replace('../#' + params);
      return;
    }
    const status = root.querySelector('#dp-status');
    status.textContent = 'Loading issue…';
    try {
      const [response, { paperHTML }] = await Promise.all([fetch(date + '.json'), import('./text.js')]);
      if (!response.ok) throw new Error('Issue unavailable');
      const issue = await response.json();
      for (const [edition, list] of [['paper', digests], ['solvers', solverDigests]]) {
        const digest = issue[edition];
        if (!digest && !archive[edition].includes(date)) continue;
        if (digest?.date !== date) throw new Error('Wrong issue');
        for (const paper of digest.papers) paper.html = paperHTML(window.katex, paper);
        list.push(digest);
      }
      dates.push(date);
    } catch {
      status.textContent = 'Could not load this issue. Reload the page or open Archive to choose another date.';
      return;
    }
  }
  const displayWeeks = config.display_weeks;
  const editions = {
    paper: { ...config, digests },
    solvers: { ...config.solvers, digests: solverDigests }
  };
  const FRONTIERS = 'optimization-frontiers';
  const results = root.querySelector('#dp-results');
  const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const paperElementId = id => `paper-${id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const formatted = (date, options) => new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
  const longDate = date => formatted(date, { year: 'numeric', month: 'long', day: 'numeric' });
  const shiftDate = (date, offset) => new Date(Date.parse(date) + offset * 86400000).toISOString().slice(0, 10);
  const weekdayIndex = date => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
  const weekOf = date => shiftDate(date, -weekdayIndex(date));
  const availableDates = new Set(dates);
  const weeks = [];
  for (let week = weekOf(dates[0]); week >= weekOf(dates.at(-1)); week = shiftDate(week, -7)) weeks.push(week);
  const state = { edition: 'paper', date: dates[0], direction: 'all', query: '', expired: false };
  const searchInput = root.querySelector('#dp-search-input');
  const normalizeSearch = value => String(value).normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
  // Both editions use one calendar and renderer, with separate data and filters.
  const filters = new Map();
  for (const edition of Object.values(editions)) {
    edition.byDate = new Map(edition.digests.map(d => [d.date, d]));
    edition.allPapers = edition.digests.flatMap(d => d.papers);
    edition.searchText = new Map(edition.allPapers.map(paper => [paper,
      normalizeSearch([paper.title, ...paper.authors, `${paper.arxiv_id}v${paper.version}`, paper.summary].join(' '))
    ]));
  }
  function selectEdition(id) {
    state.edition = Object.hasOwn(editions, id) ? id : 'paper';
    const edition = editions[state.edition];
    document.title = archived ? edition.title + ' · ' + dates[0] : edition.title;
    root.querySelector('.dp-subbrand').textContent = edition.subtitle;
    root.querySelector('.dp-archive').href = archived ? edition.archive_url.slice('archive/'.length) : edition.archive_url;
    for (const button of root.querySelectorAll('[data-edition]')) {
      button.textContent = editions[button.dataset.edition].title;
      button.setAttribute('aria-pressed', String(button.dataset.edition === state.edition));
    }
  }
  root.querySelector('.dp-preview').hidden = !demo;
  root.querySelector('#dp-window-label').textContent = archived ? 'Archive' : `The latest ${displayWeeks} weeks`;
  root.querySelector('.dp-range-hint').textContent = `The latest ${displayWeeks} weeks · Monday–Sunday`;
  root.querySelector('.dp-footer-range').textContent = archived ? longDate(dates[0]) : `${longDate(dates.at(-1))} – ${longDate(dates[0])}`;

  function visibleDirections(papers) {
    const used = new Set(papers.flatMap(p => p.directions));
    return [{ id: 'all', name: 'All directions' }, ...editions[state.edition].directions.filter(d => d.id === FRONTIERS || used.has(d.id))];
  }
  function readLocation() {
    const params = new URLSearchParams(location.hash.slice(1));
    selectEdition(params.get('edition'));
    const requested = params.get('date');
    if (requested && !dates.includes(requested) && archive?.[state.edition].includes(requested)) {
      location.replace((archived ? archiveURL(requested) : `archive/read.html?date=${requested}`) + '#' + params);
      return;
    }
    state.expired = Boolean(requested && !dates.includes(requested));
    state.date = dates.includes(requested) ? requested : dates[0];
    state.direction = params.get('direction') || 'all';
    state.query = (params.get('q') || '').slice(0, 200);
    render();
    const id = params.get('paper');
    if (id && !state.expired && !state.query) {
      const article = document.getElementById(paperElementId(id));
      if (article) {
        article.tabIndex = -1;
        article.dataset.located = '';
        article.focus({ preventScroll: true });
        article.scrollIntoView({ block: 'start' });
      }
    }
  }
  function dayParams(date) {
    const params = new URLSearchParams({ date });
    if (state.edition !== 'paper') params.set('edition', state.edition);
    if (state.direction !== 'all') params.set('direction', state.direction);
    return params;
  }
  function saveLocation() {
    const params = dayParams(state.date);
    if (state.query.trim()) params.set('q', state.query.trim());
    history.replaceState(null, '', `#${params}`);
  }
  function empty(title, body) {
    return `<div class="dp-empty"><strong>${escape(title)}</strong>${body ? `<p>${escape(body)}</p>` : ''}</div>`;
  }
  function card(paper, index, date = '') {
    const readingTag = paper.historical_reading ? '<span class="dp-tag dp-tag-history" lang="zh-CN">历史补读</span>' : '';
    const tags = editions[state.edition].directions.filter(d => paper.directions.includes(d.id)).map(d => `<span class="dp-tag ${d.id === FRONTIERS ? 'dp-tag-front' : ''}">${escape(d.name)}</span>`).join('');
    const highlights = [['field', '前沿亮点'], ['special', '特别推荐']].filter(([type]) => paper.highlight_types.includes(type)).map(([type, label]) => `<span class="dp-tag dp-tag-highlight dp-highlight-${type}" lang="zh-CN">${label}</span>`).join('');
    // html fields are generated by the build from escaped text and trusted KaTeX output.
    return `<article class="dp-paper" id="${paperElementId(paper.arxiv_id)}${date ? '-' + date : ''}" aria-label="${escape(paper.title)}">
      <div class="dp-kicker"><span class="dp-number">${String(index + 1).padStart(2, '0')}</span><div class="dp-tags">${readingTag}${highlights}${tags}</div></div>
      <h3>${paper.html.title}</h3>
      <p class="dp-authors">${escape(paper.authors.join(', '))}</p>
      <p class="dp-dates">Submitted ${escape(paper.submitted)} · Updated ${escape(paper.updated)} · v${paper.version}</p>
      ${paper.html.update_note ? `<div class="dp-update" lang="zh-CN"><strong>Update</strong> · ${paper.html.update_note}</div>` : ''}
      <div class="dp-reading" lang="zh-CN">
        <span class="dp-guide-label">导读</span>
        <div class="dp-abstract">${paper.html.summary}</div>
        <div class="dp-reason"><strong>推荐理由</strong>　<span>${paper.html.reason}</span></div>
      </div>
      <details class="dp-original"><summary>Abstract</summary><div class="dp-original-text" lang="en">${paper.html.abstract}</div></details>
      <div class="dp-actions">${demo ? '<span class="dp-meta">Illustrative paper · No source link</span>' : `<a class="dp-source" href="https://arxiv.org/abs/${escape(paper.arxiv_id)}v${paper.version}" target="_blank" rel="noopener noreferrer">Read on arXiv ↗</a>`}</div>
    </article>`;
  }
  function renderCalendar() {
    if (archived) {
      const links = archive[state.edition];
      const previous = links.find(date => date < state.date);
      const next = links.findLast(date => date > state.date);
      const adjacent = (date, label) => date ? `<a href="${archiveURL(date)}#${escape(dayParams(date))}">${label}</a>` : '<span></span>';
      const latest = state.edition === 'solvers' ? '../#edition=solvers' : '../';
      root.querySelector('.dp-calendar').innerHTML = `<nav class="dp-issue-nav" aria-label="Browse issues">
        ${adjacent(previous, '‹ Previous')}<a href="${latest}">Latest</a>${adjacent(next, 'Next ›')}</nav>`;
      return;
    }
    const week = weekOf(state.date);
    const index = weeks.indexOf(week);
    const end = shiftDate(week, 6);
    root.querySelector('#dp-week-range').textContent = `${formatted(week, { month: 'short', day: 'numeric' })} – ${formatted(end, { month: 'short', day: 'numeric', year: 'numeric' })}`;
    root.querySelector('[data-week-step="1"]').disabled = index === weeks.length - 1;
    root.querySelector('[data-week-step="-1"]').disabled = index === 0;
    root.querySelector('.dp-week-tabs').innerHTML = weeks.map((start, i) => `<button type="button" class="dp-week-tab" data-week="${start}" aria-label="${longDate(start)} – ${longDate(shiftDate(start, 6))}" aria-pressed="${start === week}">${i === 0 ? 'This week' : i === 1 ? 'Last week' : `${i} weeks ago`}</button>`).reverse().join('');
    root.querySelector('.dp-datebar').innerHTML = Array.from({ length: 7 }, (_, i) => {
      const date = shiftDate(week, i);
      return `<button type="button" class="dp-date" data-date="${date}" aria-label="${longDate(date)}" aria-pressed="${!state.expired && !state.query.trim() && state.date === date}" ${availableDates.has(date) ? '' : 'disabled'}><span>${formatted(date, { weekday: 'short' })}</span><b>${Number(date.slice(-2))}</b></button>`;
    }).join('');
  }
  function chooseWeek(week) {
    if (!weeks.includes(week)) return false;
    const available = Array.from({ length: 7 }, (_, i) => shiftDate(week, i)).filter(date => availableDates.has(date));
    const candidate = shiftDate(week, weekdayIndex(state.date));
    state.date = candidate < available[0] ? available[0] : candidate > available.at(-1) ? available.at(-1) : candidate;
    return true;
  }
  // Keep the full sheet out of the initial page load, even for the first day.
  const overviewButton = root.querySelector('.dp-view-overview');
  const overviewDialog = root.querySelector('#dp-overview');
  const overviewImage = root.querySelector('.dp-overview-img');
  const overviewState = root.querySelector('.dp-overview-state');
  const overviewSave = root.querySelector('.dp-overview-save');
  overviewButton.addEventListener('click', () => {
    const { byDate, title } = editions[state.edition];
    const url = byDate.get(state.date)?.overview;
    if (overviewButton.hidden || !url) return;
    const label = `${title} · ${state.date}`;
    root.querySelector('#dp-overview-title').textContent = label;
    overviewSave.href = url;
    overviewSave.download = `daily-${state.edition}-${state.date}.png`;
    overviewSave.hidden = true;
    overviewState.textContent = '正在加载速览图…';
    overviewState.hidden = false;
    overviewImage.hidden = true;
    overviewImage.alt = `${label} 亮点论文速览`;
    overviewImage.onload = () => {
      overviewState.hidden = true;
      overviewSave.hidden = false;
      overviewImage.hidden = false;
    };
    overviewImage.onerror = () => {
      overviewState.textContent = '速览图暂时无法加载，请关闭后重试。';
    };
    overviewImage.src = url;
    overviewDialog.showModal();
    root.querySelector('.dp-overview-body').scrollTop = 0;
  });
  root.querySelector('.dp-overview-close').addEventListener('click', () => overviewDialog.close());
  overviewDialog.addEventListener('click', event => {
    if (event.target === overviewDialog) overviewDialog.close();
  });

  function render() {
    const { digests, byDate, allPapers, searchText } = editions[state.edition];
    const digest = byDate.get(state.date);
    const terms = normalizeSearch(state.query).split(' ').filter(Boolean);
    const searching = terms.length > 0;
    if (overviewDialog.open) overviewDialog.close();
    overviewButton.hidden = searching || state.expired || !digest?.overview;
    const matches = paper => terms.every(term => searchText.get(paper).includes(term));
    const papers = searching ? allPapers.filter(matches) : digest?.papers || [];
    if (searchInput.value !== state.query) searchInput.value = state.query;
    root.querySelector('.dp-search-clear').hidden = !state.query;
    const directions = visibleDirections(searching ? allPapers : papers);
    if (!directions.some(d => d.id === state.direction)) state.direction = 'all';
    root.querySelector('.dp-directions').innerHTML = directions.map(d => `<button type="button" class="dp-direction ${d.id === FRONTIERS ? 'dp-frontier' : ''}" data-direction="${d.id}" aria-pressed="${d.id === state.direction}"><span>${escape(d.name)}</span><small>${d.id === 'all' ? papers.length : papers.filter(p => p.directions.includes(d.id)).length}</small></button>`).join('');
    root.querySelector('.dp-mobile-direction').innerHTML = directions.map(d => `<option value="${d.id}" ${d.id === state.direction ? 'selected' : ''}>${escape(d.name)}</option>`).join('');
    renderCalendar();
    if (searching) {
      const count = papers.filter(paper => state.direction === 'all' || paper.directions.includes(state.direction)).length;
      root.querySelector('#dp-date-title').textContent = 'Search results';
      root.querySelector('#dp-status').textContent = `${count} ${count === 1 ? 'paper' : 'papers'} · ${archived ? 'This issue' : 'Latest ' + displayWeeks + ' weeks'}`;
      let index = 0;
      results.innerHTML = digests.map(day => {
        const found = day.papers.filter(paper => matches(paper) && (state.direction === 'all' || paper.directions.includes(state.direction)));
        if (!found.length) return '';
        const params = dayParams(day.date);
        return `<section class="dp-paper-group"><div class="dp-summary-line"><h2><a href="#${params}">${longDate(day.date)}</a></h2><span>${found.length} 篇</span></div>${found.map(paper => card(paper, index++, day.date)).join('')}</section>`;
      }).join('') || empty('No matching papers', 'Try a shorter keyword or clear the search.');
      return;
    }
    root.querySelector('#dp-date-title').textContent = state.expired ? 'Digest unavailable' : longDate(state.date);
    root.querySelector('#dp-status').textContent = state.expired ? '' : !digest ? 'Not available' : digest.status === 'incomplete' ? 'Retrieval incomplete' : 'Updated';
    if (state.expired) { results.innerHTML = empty('This date is outside the current reading window', 'Use Archive for earlier digests, or select a recent date.'); return; }
    if (!digest) { results.innerHTML = empty('No digest available for this date', 'A recommendation result has not been published.'); return; }
    let notice = digest.status === 'incomplete' ? empty('Retrieval is incomplete', 'The available recommendations are verified; screening for this date is not yet complete.') : '';
    if (['all', FRONTIERS].includes(state.direction)) {
      if (digest.frontiers_status === 'no_matches') notice += '<p class="dp-frontier-status"><strong>Optimization Frontiers</strong> · No suitable papers today.</p>';
      if (digest.frontiers_status === 'incomplete') notice += '<p class="dp-frontier-status"><strong>Optimization Frontiers</strong> · Screening incomplete.</p>';
    }
    const filtered = papers.filter(p => state.direction === 'all' || p.directions.includes(state.direction));
    if (!filtered.length) {
      results.innerHTML = notice + (state.direction === 'all' && digest.status === 'complete' ? empty('No suitable papers today', '') : '');
      return;
    }
    const buckets = [[], []];
    for (const paper of filtered) buckets[paper.highlight_types.length ? 0 : 1].push(paper);
    const labels = ['亮点论文', '剩余推荐'];
    let index = 0;
    results.innerHTML = notice + buckets.map((items, bucket) => items.length ? `<section class="dp-paper-group" aria-labelledby="dp-group-${bucket}"><div class="dp-summary-line"><h2 id="dp-group-${bucket}" lang="zh-CN">${labels[bucket]}</h2><span>${items.length} 篇</span></div>${items.map(paper => card(paper, index++)).join('')}</section>` : '').join('');
  }
  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || !root.contains(button) || button.disabled) return;
    if ('clearSearch' in button.dataset) {
      state.query = ''; render(); saveLocation(); searchInput.focus(); return;
    }
    const { edition, direction, date, week, weekStep } = button.dataset;
    if (edition) {
      if (edition === state.edition) return;
      filters.set(state.edition, { date: state.date, query: state.query, direction: state.direction });
      selectEdition(edition);
      const saved = filters.get(state.edition);
      state.query = saved?.date === state.date ? saved.query : '';
      state.direction = saved?.date === state.date ? saved.direction : 'all';
      state.expired = false;
      render(); saveLocation(); return;
    }
    let focusSelector;
    if (week || weekStep) {
      const target = week || weeks[weeks.indexOf(weekOf(state.date)) + Number(weekStep)];
      if (!chooseWeek(target)) return;
      state.query = '';
      focusSelector = week ? `[data-week="${target}"]` : `[data-week-step="${weekStep}"]`;
    } else if (date && availableDates.has(date)) {
      state.date = date;
      state.query = '';
      focusSelector = `[data-date="${date}"]`;
    } else if (direction) {
      state.direction = direction;
      focusSelector = `[data-direction="${direction}"]`;
    } else return;
    state.expired = false;
    render(); saveLocation();
    const focusTarget = root.querySelector(focusSelector);
    (focusTarget?.disabled ? root.querySelector(`[data-week="${weekOf(state.date)}"]`) : focusTarget)?.focus();
  });
  root.querySelector('.dp-mobile-direction').addEventListener('change', event => {
    state.direction = event.target.value; state.expired = false; render(); saveLocation();
  });
  function updateSearch(value) {
    state.query = value.slice(0, 200); render(); saveLocation();
  }
  searchInput.addEventListener('input', event => {
    if (!event.isComposing) updateSearch(event.target.value);
  });
  searchInput.addEventListener('compositionend', event => updateSearch(event.target.value));
  window.addEventListener('hashchange', readLocation);
  readLocation();
  startVisitCounter();

  function startVisitCounter() {
    // Load only on the published site; date/direction navigation shares one badge.
    if (demo || location.origin !== 'https://perryopytixz.github.io' || location.pathname !== '/daily-paper/' || window.__dailyPaperVisitsRequested) return;
    window.__dailyPaperVisitsRequested = true;
    const counter = root.querySelector('.dp-visit-counter');
    const badge = root.querySelector('.dp-visit-badge');
    const fallback = root.querySelector('.dp-visit-fallback');
    const status = root.querySelector('.dp-visit-status');
    counter.hidden = false;
    counter.title = '本站累计访问次数，跨日报日期持续累积。';
    fallback.hidden = false;
    status.textContent = '读取中…';
    let loaded = false, timeout;
    function unavailable() {
      if (loaded) return;
      clearTimeout(timeout);
      status.textContent = '暂不可用';
    }
    badge.onload = () => {
      loaded = true;
      clearTimeout(timeout);
      badge.hidden = false;
      fallback.hidden = true;
    };
    badge.onerror = unavailable;
    timeout = setTimeout(unavailable, 12000);
    const params = new URLSearchParams({ view: 'total', label: '累计访问', extraCount: '16', style: 'flat-square', color: 'transparent', labelColor: 'transparent' });
    badge.src = `https://hits.sh/perryopytixz.github.io/daily-paper.svg?${params}`;
  }
})();
