/**
 * Pure mapping rules for PR feedback: reactions, plain replies and reaction
 * actors. No I/O here, so every rule is unit-testable without GitHub.
 */

export type Polarity = 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
export type ReactionValue = 'THUMBS_UP' | 'THUMBS_DOWN' | 'HEART' | 'HOORAY' | 'ROCKET' | 'LAUGH' | 'CONFUSED' | 'EYES';
export type ReplyValue = 'ACCEPTED' | 'REJECTED' | 'WILL_FIX_LATER' | 'UNCLEAR';
export type AddressedValue = 'ADDRESSED' | 'NOT_ADDRESSED' | 'OUTDATED' | 'UNKNOWN';

/** GraphQL ReactionContent and REST reaction `content` spellings, both accepted. */
const REACTION_ALIASES: Record<string, ReactionValue> = {
  THUMBS_UP: 'THUMBS_UP', '+1': 'THUMBS_UP',
  THUMBS_DOWN: 'THUMBS_DOWN', '-1': 'THUMBS_DOWN',
  HEART: 'HEART', HOORAY: 'HOORAY', ROCKET: 'ROCKET',
  LAUGH: 'LAUGH', CONFUSED: 'CONFUSED', EYES: 'EYES',
};

/**
 * 👍 ❤️ 🎉 🚀 read as agreement and 👎 as disagreement. 😕 (confused), 😄
 * (laugh) and 👀 (looking) are ambiguous, so they are kept but never counted
 * as a verdict either way.
 */
const REACTION_POLARITY: Record<ReactionValue, Polarity> = {
  THUMBS_UP: 'POSITIVE', HEART: 'POSITIVE', HOORAY: 'POSITIVE', ROCKET: 'POSITIVE',
  THUMBS_DOWN: 'NEGATIVE',
  LAUGH: 'NEUTRAL', CONFUSED: 'NEUTRAL', EYES: 'NEUTRAL',
};

export function mapReaction(content: unknown): { value: ReactionValue; polarity: Polarity } | null {
  if (typeof content !== 'string') return null;
  const value = REACTION_ALIASES[content.trim()] ?? REACTION_ALIASES[content.trim().toUpperCase()];
  return value ? { value, polarity: REACTION_POLARITY[value] } : null;
}

export const REPLY_POLARITY: Record<ReplyValue, Polarity> = {
  ACCEPTED: 'POSITIVE', WILL_FIX_LATER: 'POSITIVE', REJECTED: 'NEGATIVE', UNCLEAR: 'NEUTRAL',
};

/** Longest reply text the classifier looks at. Reply text is untrusted and never stored. */
export const MAX_REPLY_CHARS = 2000;

/** Strip quoted text, code and links so a quoted bot sentence cannot vote. */
function plainReplyText(body: string): string {
  return body.slice(0, MAX_REPLY_CHARS)
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .split(/\r?\n/).filter(line => !/^\s*>/.test(line)).join('\n')
    .replace(/<!--[\s\S]*?(-->|$)/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[‘’]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    // A question ("is this fixed?") is not a verdict, so questions never vote.
    .split(/(?<=[.!?])\s+/).filter(sentence => !sentence.trim().endsWith('?')).join(' ');
}

const WILL_FIX_LATER = [
  /\b(?:will|i'll|we'll|i will|we will|going to|gonna|plan to|planning to)\s+(?:fix|address|handle|clean up|look at|tackle|do)\b[^.!?]{0,40}\b(?:later|follow[- ]?up|separately|another pr|a separate pr|next pr|next sprint|future)\b/,
  /\b(?:follow[- ]?up|separate|future|another|next)\s+(?:pr|pull request|issue|ticket|change)\b/,
  /\b(?:tracked|tracking) (?:in|by|as)\b/,
  /\b(?:filed|opened|created|raised)\s+(?:an? )?(?:issue|ticket|bug)\b/,
  /\bnot (?:in|for) this (?:pr|pull request|change)\b/,
  /\b(?:todo|later)\b[^.!?]{0,20}\bfix\b/,
];
const REJECTED = [
  /\bwon'?t fix\b/, /\bwont fix\b/, /\bwill not fix\b/, /\bnot (?:going|gonna) to fix\b/,
  /\bnot an? (?:real )?(?:bug|issue|problem|concern|vulnerability)\b/,
  /\bfalse (?:positive|alarm)\b/,
  /\b(?:this|that|it) is (?:intended|intentional|expected|by design|fine|ok|okay|safe)\b/,
  /\b(?:intended|intentional|by design|working as intended|works as intended|as designed|expected behaviou?r)\b/,
  /\b(?:does ?n[o']t|does not|doesn't) apply\b/, /\bnot applicable\b/, /\bnot relevant\b/, /\birrelevant\b/,
  /\b(?:no need|not needed|unnecessary|not necessary)\b/,
  /\bi disagree\b/, /\bdisagree\b/,
  /\b(?:already|is) (?:handled|covered|validated|checked|sanitized|escaped) (?:by|in|elsewhere|upstream)\b/,
  /\b(?:the )?(?:bot|review|reviewer|tool) is wrong\b/,
  /\bnot (?:a )?valid\b/, /\binvalid (?:finding|suggestion|comment)\b/,
];
const ACCEPTED_TERMS = [
  'fixed', 'fix pushed', 'pushed a fix', 'done', 'addressed', 'resolved', 'applied', 'updated', 'changed it',
  'good catch', 'nice catch', 'great catch', 'good find', 'nice find', 'good point', 'fair point',
  'agreed', 'you\'re right', 'you are right', 'makes sense', 'will fix', 'i\'ll fix', 'we\'ll fix', 'fixing',
  'thanks for catching', 'valid point', 'valid finding',
].map(term => new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'));
const NEGATION = /\b(?:not|never|no|isn't|wasn't|aren't|hasn't|haven't|didn't|don't|doesn't|won't|can't|cannot|nothing)\s+(?:\w+\s+)?$/;

function acceptedMatch(text: string): boolean {
  for (const pattern of ACCEPTED_TERMS) {
    for (const match of text.matchAll(pattern)) {
      const before = text.slice(Math.max(0, match.index - 24), match.index);
      if (!NEGATION.test(before)) return true;
    }
  }
  return false;
}

/** Text addressed to Pull Pilot belongs to the chat feature, not to feedback learning. */
export function addressesBot(body: string, botHandles: string[] = []): boolean {
  const text = body.slice(0, MAX_REPLY_CHARS).toLowerCase();
  const handles = ['pullpilot', 'pull-pilot', ...botHandles.map(h => h.toLowerCase().replace(/\[bot\]$/, ''))]
    .filter(Boolean);
  return handles.some(handle => new RegExp(`(^|[^\\w-])@${handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\[bot\\])?(?![\\w-])`).test(text));
}

/**
 * Deterministic classification of a plain reply under a Pull Pilot comment.
 * Returns null for text addressed to the bot (owned by the chat feature).
 * Mixed or unrecognised wording is UNCLEAR, which never counts either way:
 * an unknown verdict is better than a wrong one.
 */
export function classifyReply(body: unknown, botHandles: string[] = []): ReplyValue | null {
  if (typeof body !== 'string') return 'UNCLEAR';
  if (addressesBot(body, botHandles)) return null;
  const text = plainReplyText(body);
  if (!text) return 'UNCLEAR';
  const later = WILL_FIX_LATER.some(p => p.test(text));
  const rejected = REJECTED.some(p => p.test(text));
  const accepted = acceptedMatch(text);
  if (later && !rejected) return 'WILL_FIX_LATER';
  if (rejected && !accepted && !later) return 'REJECTED';
  if (accepted && !rejected) return 'ACCEPTED';
  return 'UNCLEAR';
}

/** GitHub bots and apps never vote, and neither does the identity Pull Pilot posts as. */
export function isAutomatedActor(actor: { id?: string | null; login?: string | null; type?: string | null },
  postingAuthorId?: string | null): boolean {
  if (!actor.id || !/^\d+$/.test(actor.id)) return true;
  if (postingAuthorId && actor.id === postingAuthorId) return true;
  if (actor.type && actor.type !== 'User') return true;
  return !actor.login || /\[bot\]$/i.test(actor.login);
}
