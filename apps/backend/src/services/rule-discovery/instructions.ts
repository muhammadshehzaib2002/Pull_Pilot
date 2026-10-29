import picomatch from 'picomatch';
import type { DiscoveredRule, DiscoveryFile } from './types';
import { STEERING, makeRule } from './shared';

/** Files teams already write to brief AI tools and contributors on project rules. */
export const INSTRUCTION_FILE_PATTERNS = [
  '**/CLAUDE.md', '**/AGENTS.md', '**/GEMINI.md', '.cursorrules', '.windsurfrules', '.clinerules',
  '.cursor/rules/**/*.{md,mdc}', '.github/copilot-instructions.md', '.github/instructions/**/*.instructions.md',
  '.windsurf/rules/**/*.md', '.devin/rules/**/*.md', '.clinerules/**/*.md', '.cline/rules/**/*.md',
  'CONTRIBUTING.md', '.github/CONTRIBUTING.md', 'docs/CONTRIBUTING.md', 'CONVENTIONS.md',
];
const isInstructionPath = picomatch(INSTRUCTION_FILE_PATTERNS, { dot: true, nocase: false });
// Assistant skill folders (e.g. .clinerules/skills/) hold how-to steps, not project rules.
export const isInstructionFile = (path: string) => isInstructionPath(path) && !/(?:^|\/)\.[^/]+\/skills\//.test(path)
  && !path.split('/').some(part => part === 'node_modules' || part === 'vendor');

export const MAX_RULES_PER_INSTRUCTION_FILE = 30;
const MAX_INSTRUCTION_CHARS = 300;
export const MAX_INSTRUCTION_RULES = 40;

const DIRECTIVE = /\b(never|always|must|must not|do not|don't|should not|shouldn't|avoid|required|requires?|every|mandatory|forbidden|prefer|only|instead of)\b/i;
// Lines about how a person or agent works (commands, commits, replies) say nothing about the code.
const WORKFLOW = /\b(commit(s|ted)?|push(es|ed)?|git |branch(es)?|pull request|pr description|reply|replies|answer(s|ing)?|explain|ask the user|terminal|subagent|claude|codex|copilot|run (the )?tests?|tests? yourself|npm run|npx |docker |summar(y|ise|ize))\b/i;
const CODE_NOUN = /\b(query|queries|function|endpoint|route|column|field|table|schema|validation|validate|error|exception|null|undefined|async|await|transaction|timezone|date|response|request|middleware|index|type|interface|class|component|import|api|create|insert|update|delete)\b/i;
// Words about tooling, process and communication: such a line is about how people work, not what the code must do.
const PROCESS = /\b(prisma db execute|mysql|command|cli|qa|grep|docker|containers?|volumes?|seed(s|ed)?|clone|database_url|env files?|\.env|deploy(s|ed|ment)?|scanner|gitleaks|reviewer|review round|documentation|docs\/|postman|bruno|ask|tell|say so|jargon|analogy|founder|filename|session|ci\b|staging|production|local (db|database)|test (db|database|runs?|suites?|command))\b|\.md\b/i;
const PROCESS_HEADING = /\b(docker|database|tests? run|answer|communicat|tone|writing style|explain|review(ing)?\b|report|commit|git\b|deploy|release|incident|documentation|docs map|secret|scanner|danger|setup|install|workflow|process)\b/i;
const TEST_RULE = /\b(tests?|specs?|fixtures?|e2e|mocks?|assert(ion)?s?|sample data|fake values?)\b/i;
export const TEST_FILE_GLOBS = ['**/*.{test,spec}.*', '**/__tests__/**', '**/tests/**', '**/test/**', '**/e2e/**'];

interface Candidate { text: string; line: number; score: number; tests: boolean }

/** Blank out fenced code and HTML comments so line numbers survive. */
function proseOnly(content: string): string[] {
  const lines = content.replace(/<!--[\s\S]*?-->/g, match => match.replace(/[^\n]/g, '')).split('\n');
  let fence: string | null = null;
  return lines.map(line => {
    const marker = /^\s*(```|~~~)/.exec(line)?.[1];
    if (fence) { if (marker === fence) fence = null; return ''; }
    if (marker) { fence = marker; return ''; }
    return line;
  });
}

function stripMarkdown(text: string): string {
  return text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/(\*\*|__)(.+?)\1/g, '$2').replace(/^\s*>\s?/, '').trim();
}

/** List items with their continuation lines, and plain paragraphs, with the line and heading they sit under. */
function blocks(lines: string[]): { text: string; line: number; heading: string }[] {
  const out: { text: string; line: number; heading: string }[] = [];
  let current: { parts: string[]; line: number } | null = null;
  let heading = '';
  const flush = () => { if (current) out.push({ text: current.parts.join(' '), line: current.line, heading }); current = null; };
  lines.forEach((raw, index) => {
    const line = raw.replace(/\r$/, '');
    const title = /^\s*#+\s*(.*)$/.exec(line);
    if (title) { flush(); heading = title[1]; return; }
    if (!line.trim() || /^\s*\|/.test(line) || /^\s*([-*_]\s*){3,}$/.test(line)) { flush(); return; }
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) { flush(); current = { parts: [item[1]], line: index + 1 }; return; }
    if (current) current.parts.push(line.trim());
    else current = { parts: [line.trim()], line: index + 1 };
  });
  flush();
  return out;
}

// Abbreviations such as "e.g." end with a dot but do not end the sentence.
const SENTENCE_BREAK = /(?<=[.!?])(?<!\b(?:e\.g|i\.e|etc|vs|cf)\.)\s+/;

/** Bound a long block to its rule-bearing sentences, in their original order, instead of cutting mid-thought. */
function boundSentences(text: string, sourceText = ''): string {
  if (text.length <= MAX_INSTRUCTION_CHARS) return text;
  const sentences = text.split(SENTENCE_BREAK);
  const weight = (sentence: string) => (DIRECTIVE.test(sentence) ? 2 : 0) + (codeTokens(sentence).some(token => sourceText.includes(token)) ? 2 : 0);
  const order = sentences.map((sentence, index) => ({ sentence, index, weight: index === 0 ? weight(sentence) + 1 : weight(sentence) }))
    .sort((a, b) => b.weight - a.weight || a.index - b.index);
  const kept = new Set<number>();
  let length = 0;
  for (const item of order) {
    if (!item.weight || length + item.sentence.length + 1 > MAX_INSTRUCTION_CHARS) continue;
    kept.add(item.index);
    length += item.sentence.length + 1;
  }
  return kept.size ? sentences.filter((_, index) => kept.has(index)).join(' ') : text;
}

/** Code identifiers a rule names, such as `getCachedTimezone()` or `deletedAt: null`, reduced to their leading name. */
const codeTokens = (text: string) => [...text.matchAll(/`([^`]+)`/g)]
  .map(match => /[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/.exec(match[1])?.[0] ?? '').filter(token => token.length >= 4);

/** Scores a block by how surely it states a rule about the code; a rule naming identifiers the code really uses ranks highest. */
function candidates(file: DiscoveryFile, sourceText: string): Candidate[] {
  return blocks(proseOnly(file.content)).flatMap(block => {
    const text = boundSentences(stripMarkdown(block.text), sourceText);
    if (text.length < 15 || !DIRECTIVE.test(text) || WORKFLOW.test(text) || STEERING.test(text)) return [];
    const inCode = codeTokens(text).some(token => sourceText.includes(token));
    const score = (inCode ? 3 : 0) + (CODE_NOUN.test(text) ? 1 : 0) + (/\b(never|always|must)\b/i.test(text) ? 1 : 0)
      - (PROCESS.test(text) ? 3 : 0) - (PROCESS_HEADING.test(block.heading) ? 2 : 0);
    return score >= 2 ? [{ text, line: block.line, score, tests: TEST_RULE.test(text) }] : [];
  });
}

/** A nested instruction file speaks for its own directory only. */
function scopeFor(path: string): string[] | undefined {
  const dir = path.split('/').slice(0, -1).filter(part => !part.startsWith('.')).join('/');
  const nested = path.includes('/') && !path.startsWith('.') && !/^docs\//.test(path);
  return nested && dir ? [`${dir}/**`] : undefined;
}

// Root files speak for the whole repository, so they claim the shared budget first.
const byDepthThenPath = (a: DiscoveryFile, b: DiscoveryFile) =>
  a.path.split('/').length - b.path.split('/').length || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** Learns directive sentences about the code from instruction files, highest-signal first. `sources` lets a rule prove it names real code. */
export function extractInstructionRules(files: DiscoveryFile[], sources: DiscoveryFile[] = []): DiscoveredRule[] {
  const sourceText = sources.map(file => file.content).join('\n');
  const seen = new Set<string>();
  const rules: DiscoveredRule[] = [];
  for (const file of [...files].filter(item => isInstructionFile(item.path)).sort(byDepthThenPath)) {
    const picked = candidates(file, sourceText).sort((a, b) => b.score - a.score || a.line - b.line).slice(0, MAX_RULES_PER_INSTRUCTION_FILE)
      .sort((a, b) => a.line - b.line);
    for (const candidate of picked) {
      const key = candidate.text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      // A rule about tests only applies when tests are under review.
      const include = scopeFor(file.path) ?? (candidate.tests ? TEST_FILE_GLOBS : undefined);
      rules.push(makeRule({ source: 'INSTRUCTIONS', guideline: candidate.text, evidence: `${file.path}:${candidate.line}`,
        confidence: candidate.score >= 4 ? 'HIGH' : 'MEDIUM', ...(include ? { include } : {}) }));
    }
  }
  return rules.slice(0, MAX_INSTRUCTION_RULES);
}
