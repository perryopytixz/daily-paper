export const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function requireThat(condition, message) { if (!condition) throw new Error(message); }

// Input is plain text with TeX delimiters. HTML from content is always escaped.
export function formatText(katex, input, { paragraphs = false } = {}) {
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

export function paperHTML(katex, paper) {
  const html = {};
  for (const field of ['title', 'abstract', 'summary', 'reason', 'update_note']) {
    if (paper[field]) html[field] = formatText(katex, paper[field], { paragraphs: field === 'summary' });
  }
  return html;
}
