/**
 * Pure decisions about whether a PR comment is addressed to Pull Pilot.
 * No network, database or model access: the webhook uses this before any work,
 * and the worker repeats it on the comment text it fetches from GitHub.
 */

/** Hidden marker on every chat reply. A comment carrying it is never answered. */
export const CHAT_REPLY_MARKER = '<!-- pullpilot-chat:v1 -->';
const REVIEW_DELIVERY_MARKER = '<!-- aipr-delivery:';

export const MAX_QUESTION_CHARS = 2000;

/** Quoted lines and code are someone else's words, not a new request to the bot. */
export function stripQuotedAndCode(body: string): string {
  const text = body.replace(/\r\n?/g, '\n');
  const withoutFences = text.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1[^\n]*$|(?![\s\S]))/gm, ' ');
  return withoutFences.split('\n').filter(line => !/^\s*>/.test(line)).join('\n').replace(/`[^`\n]*`/g, ' ');
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function mentionPattern(handles: string[], flags: string): RegExp {
  return new RegExp(`(^|[^\\w@/.-])@(?:${handles.map(escapeRegExp).join('|')})(?:\\[bot\\])?(?![\\w-])`, flags);
}

export function mentionsBot(body: string, handles: string[]): boolean {
  return handles.length > 0 && mentionPattern(handles, 'i').test(stripQuotedAndCode(body));
}

/** The request without quoted lines or bot mentions, bounded for the prompt. Code the requester wrote is kept. */
export function questionText(body: string, handles: string[]): string {
  const stripped = body.replace(/\r\n?/g, '\n').split('\n').filter(line => !/^\s*>/.test(line)).join('\n');
  const text = (handles.length ? stripped.replace(mentionPattern(handles, 'gi'), '$1') : stripped).replace(/[ \t]+/g, ' ').trim();
  return text.length > MAX_QUESTION_CHARS ? text.slice(0, MAX_QUESTION_CHARS) : text;
}

export function looksLikeQuestion(body: string): boolean {
  return stripQuotedAndCode(body).includes('?');
}

/** A comment written by Pull Pilot or any other automation. */
export function isAutomatedComment(input: { body: string; authorType?: string; authorLogin?: string; viaApp?: boolean; senderType?: string }): boolean {
  if (input.viaApp) return true;
  if (input.authorType === 'Bot' || input.senderType === 'Bot') return true;
  if (input.authorLogin && /\[bot\]$/i.test(input.authorLogin)) return true;
  return input.body.includes(CHAT_REPLY_MARKER) || input.body.includes(REVIEW_DELIVERY_MARKER);
}

/**
 * Deterministic guard for the feedback command. The model classifies intent, but
 * feedback is only recorded when the requester's own words say the finding is wrong
 * or not useful. Text quoted from code, the PR or tool output cannot satisfy this.
 */
export function hasFeedbackCommand(question: string): boolean {
  return /\bfalse[\s-]*positives?\b|\bnot\s+(?:a\s+)?(?:real\s+)?(?:bug|issue|problem|defect|vulnerability)\b|\b(?:is|was|looks|seems)\s+(?:wrong|incorrect|invalid)\b|\bthis\s+(?:finding\s+)?is\s+(?:wrong|incorrect|noise)\b|\bnot\s+(?:useful|helpful|relevant|applicable)\b|\bunhelpful\b|\bnoise\b|\bdoes(?:n['’]t|\s+not)\s+apply\b|\b(?:intended|by\s+design)\b|\bduplicate\b|\bout\s+of\s+scope\b/i.test(question);
}

export type ChatTrigger = 'MENTION' | 'THREAD_QUESTION';

/** MENTION when the bot is named; THREAD_QUESTION for a question replying in a Pull Pilot thread (caller verifies the thread). */
export function chatTrigger(body: string, handles: string[], inReplyToId: string | undefined): ChatTrigger | null {
  if (mentionsBot(body, handles)) return 'MENTION';
  if (inReplyToId && looksLikeQuestion(body)) return 'THREAD_QUESTION';
  return null;
}
