import katex from 'katex';

export const FRONTIERS = 'optimization-frontiers';
export const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function requireThat(condition, message) { if (!condition) throw new Error(message); }
function text(value) { return typeof value === 'string' && value.trim().length > 0; }
function keys(value, required, optional = []) {
  requireThat(value && typeof value === 'object' && !Array.isArray(value), 'Expected an object');
  for (const key of required) requireThat(Object.hasOwn(value, key), `Missing field: ${key}`);
  for (const key of Object.keys(value)) requireThat([...required, ...optional].includes(key), `Unknown field: ${key}`);
}
export function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
export function weekWindow(today, count) {
  requireThat(validDate(today), 'Build date must be YYYY-MM-DD');
  requireThat(Number.isInteger(count) && count >= 1 && count <= 8, 'display_weeks must be 1–8');
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  const days = (count - 1) * 7 + weekday + 1;
  return Array.from({ length: days }, (_, i) => new Date(Date.parse(today) - i * 86400000).toISOString().slice(0, 10));
}
export function validateConfig(config) {
  keys(config, ['title', 'archive_url', 'display_weeks', 'timezone', 'directions']);
  requireThat(text(config.title) && /^https:\/\/github\.com\//.test(config.archive_url), 'Invalid site title or archive URL');
  requireThat(Number.isInteger(config.display_weeks) && config.display_weeks >= 1 && config.display_weeks <= 8, 'display_weeks must be 1–8');
  new Intl.DateTimeFormat('en', { timeZone: config.timezone });
  requireThat(Array.isArray(config.directions) && config.directions.length > 0, 'Directions must be configured');
  const ids = new Set(), names = new Set();
  for (const direction of config.directions) {
    keys(direction, ['id', 'name']);
    requireThat(typeof direction.id === 'string' && /^[a-z][a-z0-9-]*$/.test(direction.id) && direction.id !== 'all', 'Invalid direction ID');
    requireThat(text(direction.name) && !ids.has(direction.id) && !names.has(direction.name), 'Duplicate or empty direction');
    ids.add(direction.id); names.add(direction.name);
  }
  requireThat(config.directions[0].id === FRONTIERS, 'Optimization Frontiers must be first');
  return config;
}

// Input is plain text with TeX delimiters. HTML from content is always escaped.
export function renderText(input, { paragraphs = false } = {}) {
  const blocks = [];
  let output = '', index = 0;
  const starts = [['$$', '$$', true], ['\\[', '\\]', true], ['\\(', '\\)', false], ['$', '$', false]];
  while (index < input.length) {
    // Math is consumed as a whole below, so blank lines inside TeX stay intact.
    const boundary = paragraphs && (input[index] === '\n' || input[index] === '\r')
      ? input.slice(index).match(/^\r?\n[ \t]*\r?\n(?:[ \t]*\r?\n)*/)
      : null;
    if (boundary) {
      blocks.push(output); output = ''; index += boundary[0].length; continue;
    }
    if (input.startsWith('\\$', index)) { output += '$'; index += 2; continue; }
    const delimiter = starts.find(([open]) => input.startsWith(open, index));
    if (!delimiter) { output += escapeHTML(input[index++]); continue; }
    const [open, close, displayMode] = delimiter;
    let end = input.indexOf(close, index + open.length);
    while (end > 0 && input[end - 1] === '\\') end = input.indexOf(close, end + close.length);
    requireThat(end !== -1, `Unclosed math delimiter ${open}`);
    const expression = input.slice(index + open.length, end);
    requireThat(expression.trim(), 'Empty math expression');
    if (paragraphs && displayMode) output = output.replace(/[ \t]*\r?\n[ \t]*$/, '');
    output += katex.renderToString(expression, { displayMode, throwOnError: true, trust: false, strict: 'ignore', maxExpand: 1000, output: 'htmlAndMathml' });
    index = end + close.length;
    // A display already starts a new line; retain actual paragraph boundaries.
    if (paragraphs && displayMode) {
      const softBreak = input.slice(index).match(/^[ \t]*\r?\n(?![ \t]*\r?\n)[ \t]*/);
      if (softBreak) index += softBreak[0].length;
    }
  }
  if (!paragraphs) return output;
  blocks.push(output);
  return blocks.filter(block => block.trim()).map(block => `<p>${block.trim()}</p>`).join('');
}

export function validateDigest(digest, fileDate, config) {
  keys(digest, ['date', 'status', 'frontiers_status', 'papers'], ['highlights']);
  requireThat(validDate(digest.date) && digest.date === fileDate, 'Digest date must match its filename');
  requireThat(['complete', 'incomplete'].includes(digest.status), 'Invalid digest status');
  requireThat(['recommendations', 'no_matches', 'incomplete'].includes(digest.frontiers_status), 'Invalid frontiers_status');
  requireThat(digest.status !== 'complete' || digest.frontiers_status !== 'incomplete', 'A complete digest cannot have incomplete Frontiers');
  requireThat(Array.isArray(digest.papers), 'papers must be an array');
  const directions = new Set(config.directions.map(d => d.id));
  const ids = new Set(), orders = new Set();
  for (const paper of digest.papers) {
    keys(paper, ['arxiv_id', 'version', 'title', 'authors', 'submitted', 'updated', 'directions', 'arxiv_url', 'abstract', 'summary', 'reason', 'order'], ['update_note', 'plain_summary', 'historical_reading']);
    requireThat(typeof paper.arxiv_id === 'string' && /^(\d{4}\.\d{4,5}|[a-zA-Z][a-zA-Z.-]*\/\d{7})$/.test(paper.arxiv_id), 'Invalid base arXiv ID');
    requireThat(!ids.has(paper.arxiv_id), `Duplicate paper: ${paper.arxiv_id}`); ids.add(paper.arxiv_id);
    requireThat(Number.isInteger(paper.version) && paper.version >= 1, 'Invalid arXiv version');
    requireThat([`https://arxiv.org/abs/${paper.arxiv_id}`, `https://arxiv.org/abs/${paper.arxiv_id}v${paper.version}`].includes(paper.arxiv_url), 'arXiv URL does not match ID and version');
    for (const field of ['title', 'abstract', 'summary', 'reason']) requireThat(text(paper[field]), `Empty ${field}: ${paper.arxiv_id}`);
    requireThat(Array.isArray(paper.authors) && paper.authors.length && paper.authors.every(text), 'Authors must be a nonempty string array');
    requireThat(validDate(paper.submitted) && validDate(paper.updated) && paper.submitted <= paper.updated && paper.updated <= digest.date, 'Invalid paper dates');
    requireThat(Array.isArray(paper.directions) && paper.directions.length && paper.directions.every(d => directions.has(d)) && new Set(paper.directions).size === paper.directions.length, `Unknown or duplicate paper direction: ${paper.arxiv_id}`);
    requireThat(Number.isInteger(paper.order) && paper.order > 0 && !orders.has(paper.order), 'Reading order must be unique positive integers'); orders.add(paper.order);
    if (Object.hasOwn(paper, 'update_note')) requireThat(text(paper.update_note), 'update_note must be nonempty');
    if (Object.hasOwn(paper, 'plain_summary')) requireThat(text(paper.plain_summary), 'plain_summary must be nonempty text');
    if (Object.hasOwn(paper, 'historical_reading')) requireThat(typeof paper.historical_reading === 'boolean', 'historical_reading must be boolean');
  }
  const highlights = digest.highlights ?? [];
  requireThat(Array.isArray(highlights), 'highlights must be an array');
  const highlighted = new Set();
  for (const highlight of highlights) {
    keys(highlight, ['arxiv_id', 'label', 'text'], ['types']);
    requireThat(ids.has(highlight.arxiv_id), `Highlight paper is not in this digest: ${highlight.arxiv_id}`);
    requireThat(!highlighted.has(highlight.arxiv_id), `Duplicate highlight: ${highlight.arxiv_id}`); highlighted.add(highlight.arxiv_id);
    requireThat(text(highlight.label) && text(highlight.text), `Empty highlight: ${highlight.arxiv_id}`);
    const paper = digest.papers.find(paper => paper.arxiv_id === highlight.arxiv_id);
    requireThat(!Object.hasOwn(paper, 'plain_summary') || paper.plain_summary === highlight.text, `Highlight plain_summary must match highlight text: ${highlight.arxiv_id}`);
    const types = highlight.types === undefined ? ['field'] : highlight.types;
    requireThat(Array.isArray(types) && types.length > 0 && new Set(types).size === types.length && types.every(type => ['field', 'group'].includes(type)), `Invalid highlight types: ${highlight.arxiv_id}`);
  }
  const hasFrontiers = digest.papers.some(p => p.directions.includes(FRONTIERS));
  requireThat(digest.frontiers_status !== 'no_matches' || !hasFrontiers, 'Frontiers has papers but says no_matches');
  requireThat(digest.frontiers_status !== 'recommendations' || hasFrontiers, 'Frontiers says recommendations but has no papers');
  return digest;
}

export function prepareDigest(digest) {
  const highlights = (digest.highlights ?? []).map(highlight => ({ ...highlight, html: {
    label: renderText(highlight.label),
    text: renderText(highlight.text)
  } }));
  const typesById = new Map(highlights.map(item => [item.arxiv_id, item.types ?? ['field']]));
  const priority = paper => typesById.has(paper.arxiv_id) ? 0 : 1;
  return { ...digest, highlights, papers: [...digest.papers].sort((a, b) =>
    priority(a) - priority(b) || a.order - b.order
  ).map(p => {
    const html = {};
    for (const field of ['title', 'abstract', 'summary', 'reason', 'update_note']) if (p[field]) html[field] = renderText(p[field], { paragraphs: field === 'summary' });
    // Validate legacy copy without creating a second web introduction.
    if (p.plain_summary) renderText(p.plain_summary);
    return { ...p, highlight_types: [...(typesById.get(p.arxiv_id) ?? [])], html };
  }) };
}
