/** Plain prose cannot introduce headings, links, HTML, or additional fences. */
function escapeText(text) {
  return text.replace(/\s+/g, ' ').replace(/[!-/:-@\[-`{-~]/g, character => {
    if (character === '&') return '&amp;';
    if (character === '<') return '&lt;';
    if (character === '>') return '&gt;';
    if (character === '@') return '&#64;';
    return `\\${character}`;
  });
}

function longestBacktickRun(text) {
  let longest = 0, run = 0;
  for (const character of text) {
    run = character === '`' ? run + 1 : 0;
    if (run > longest) longest = run;
  }
  return longest;
}

/** Read-only text, never a GitHub-applicable suggestion or executable language. */
function readOnlyBlock(text) {
  const normalized = text.replace(/\r\n?/g, '\n');
  const fence = '`'.repeat(Math.max(3, longestBacktickRun(normalized) + 1));
  return `${fence}text\n${normalized}\n${fence}`;
}

function inlineCode(text) {
  const normalized = text.replace(/\s+/g, ' ').trim();
  const delimiter = '`'.repeat(longestBacktickRun(normalized) + 1);
  const padding = normalized.includes('`') ? ' ' : '';
  return `${delimiter}${padding}${normalized}${padding}${delimiter}`;
}

module.exports = { escapeText, readOnlyBlock, inlineCode };
