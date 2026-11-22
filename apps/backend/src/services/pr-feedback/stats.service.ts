/**
 * Per-repository, per-rule/category view of PR feedback for the dashboard and
 * for the (opt-in) feedback adaptation in later reviews.
 *
 * Counting is per finding comment, never per webhook: each comment gets one
 * verdict (its latest decisive reply, otherwise the net reaction of permitted
 * people), so many reactions on one comment count once.
 */
import prisma from '../../config/prisma';
import { historyCutoff } from '../historical/state';
import { LoopError } from '../feedback-loop/workflow.service';
import { prFeedbackEnabledSafe } from './settings';

export const NOISE_POLICY = { version: 'pr_feedback_v1', minDecided: 5, rejectRate: 0.6, minAddressedKnown: 10, lowAddressedRate: 0.1,
  maxRows: 20_000, windowDays: 90 } as const;

export interface SignalRow {
  deliveryId: string; analysisJobId: string; commentKind: string; signalType: string; signalKey: string; value: string; polarity: string;
  actorKey: string | null; category: string | null; severity: string | null; source: string | null; ruleKey: string | null;
  observedAt: Date | string;
}

export interface GroupStats {
  key: string; label: string; kind: 'RULE' | 'PROBE' | 'CATEGORY' | 'PLEASE_CHECK';
  category: string | null; source: string | null; ruleId: string | null;
  findings: number; thumbsUp: number; thumbsDown: number; resolved: number;
  accepted: number; rejected: number; willFixLater: number; decided: number;
  addressed: number; notAddressed: number; outdated: number; unknown: number;
  rejectRate: number | null; addressedRate: number | null;
  security: boolean; noisy: boolean; reasons: string[]; suggestion: string | null;
}

const SECURITY_SOURCES = new Set(['SAST', 'SECRETS', 'DEPENDENCIES']);

function groupOf(row: SignalRow): Pick<GroupStats, 'key' | 'kind' | 'category' | 'source' | 'ruleId'> {
  const source = row.source ?? 'LLM';
  if (row.commentKind === 'PLEASE_CHECK') return { key: `please-check:${row.category ?? 'SECURITY'}`, kind: 'PLEASE_CHECK', category: row.category, source, ruleId: null };
  if (source === 'RULES' && row.ruleKey) return { key: `rule:${row.ruleKey}`, kind: 'RULE', category: row.category, source, ruleId: row.ruleKey };
  if (SECURITY_SOURCES.has(source) && row.ruleKey) return { key: `probe:${source}:${row.ruleKey}`, kind: 'PROBE', category: row.category, source, ruleId: row.ruleKey };
  return { key: `category:${source}:${row.category ?? 'UNKNOWN'}`, kind: 'CATEGORY', category: row.category, source, ruleId: null };
}

const time = (v: Date | string) => new Date(v).getTime();

function suggestionFor(group: GroupStats, ruleNames: Map<string, string>): string | null {
  if (!group.noisy) return null;
  if (group.security) return 'Review this security check\'s recent matches before changing it. Pull Pilot never turns security checks off or downgrades them automatically.';
  if (group.kind === 'RULE') return `Consider turning off or narrowing the repository rule "${ruleNames.get(group.ruleId ?? '') ?? 'deleted rule'}" on the Rules page. Nothing changes until you do.`;
  return `Consider raising min_severity, adding an ignore pattern or a guideline for ${group.category?.toLowerCase() ?? 'these'} findings in .aipr.yml. Nothing changes until you do.`;
}

/** Pure aggregation, testable without a database. */
export function summarizePrFeedback(rows: SignalRow[], ruleNames = new Map<string, string>()) {
  const byDelivery = new Map<string, SignalRow[]>();
  for (const row of rows) byDelivery.set(row.deliveryId, [...(byDelivery.get(row.deliveryId) ?? []), row]);
  const groups = new Map<string, GroupStats>();
  const summary = { comments: 0, thumbsUp: 0, thumbsDown: 0 };
  for (const signals of byDelivery.values()) {
    const first = signals[0];
    const reactions = signals.filter(s => s.signalType === 'REACTION');
    const up = reactions.filter(s => s.value === 'THUMBS_UP').length, down = reactions.filter(s => s.value === 'THUMBS_DOWN').length;
    if (first.commentKind === 'SUMMARY') { summary.comments++; summary.thumbsUp += up; summary.thumbsDown += down; continue; }
    const id = groupOf(first);
    const group = groups.get(id.key) ?? { ...id, label: '', findings: 0, thumbsUp: 0, thumbsDown: 0, resolved: 0, accepted: 0, rejected: 0,
      willFixLater: 0, decided: 0, addressed: 0, notAddressed: 0, outdated: 0, unknown: 0, rejectRate: null, addressedRate: null,
      security: false, noisy: false, reasons: [], suggestion: null };
    group.findings++; group.thumbsUp += up; group.thumbsDown += down;
    if (signals.some(s => s.signalType === 'THREAD' && s.value === 'RESOLVED')) group.resolved++;
    // Verdict: the latest decisive reply wins; otherwise each person's net reaction.
    const replies = signals.filter(s => s.signalType === 'REPLY' && s.value !== 'UNCLEAR').sort((a, b) => time(b.observedAt) - time(a.observedAt));
    let verdict: string | null = replies[0]?.value ?? null;
    if (!verdict) {
      const perActor = new Map<string, number>();
      for (const r of reactions) if (r.actorKey) perActor.set(r.actorKey, (perActor.get(r.actorKey) ?? 0) + (r.polarity === 'POSITIVE' ? 1 : r.polarity === 'NEGATIVE' ? -1 : 0));
      const net = [...perActor.values()].reduce((n, v) => n + Math.sign(v), 0);
      verdict = net > 0 ? 'ACCEPTED' : net < 0 ? 'REJECTED' : null;
    }
    if (verdict === 'ACCEPTED') group.accepted++;
    else if (verdict === 'REJECTED') group.rejected++;
    else if (verdict === 'WILL_FIX_LATER') group.willFixLater++;
    const addressed = signals.find(s => s.signalType === 'ADDRESSED')?.value;
    if (addressed === 'ADDRESSED') group.addressed++;
    else if (addressed === 'NOT_ADDRESSED') group.notAddressed++;
    else if (addressed === 'OUTDATED') group.outdated++;
    else if (addressed === 'UNKNOWN') group.unknown++;
    groups.set(id.key, group);
  }
  const out = [...groups.values()].map(g => {
    g.decided = g.accepted + g.rejected + g.willFixLater;
    g.rejectRate = g.decided ? Math.round(g.rejected / g.decided * 1000) / 1000 : null;
    const known = g.addressed + g.notAddressed;
    g.addressedRate = known ? Math.round(g.addressed / known * 1000) / 1000 : null;
    g.security = g.category === 'SECURITY' || SECURITY_SOURCES.has(g.source ?? '') || g.kind === 'PLEASE_CHECK';
    if (g.decided >= NOISE_POLICY.minDecided && (g.rejectRate ?? 0) >= NOISE_POLICY.rejectRate) g.reasons.push('HIGH_REJECT_RATE');
    if (known >= NOISE_POLICY.minAddressedKnown && (g.addressedRate ?? 1) <= NOISE_POLICY.lowAddressedRate) g.reasons.push('LOW_ADDRESSED_RATE');
    g.noisy = g.reasons.length > 0;
    g.label = g.kind === 'RULE' ? `Rule: ${ruleNames.get(g.ruleId ?? '') ?? 'deleted rule'}`
      : g.kind === 'PROBE' ? `${g.source} check ${g.ruleId}` : g.kind === 'PLEASE_CHECK' ? 'Security (Please check)'
      : `${g.category ?? 'Other'}${g.source && g.source !== 'LLM' ? ` (${g.source})` : ''}`;
    g.suggestion = suggestionFor(g, ruleNames);
    return g;
  }).sort((a, b) => Number(b.noisy) - Number(a.noisy) || b.findings - a.findings || a.key.localeCompare(b.key));
  return { groups: out, summary };
}

export async function loadSignalRows(repositoryId: string) {
  const rows = await prisma.prFeedbackSignal.findMany({ where: { repositoryId, analysisJob: { createdAt: { gte: historyCutoff() } } },
    select: { deliveryId: true, analysisJobId: true, commentKind: true, signalType: true, signalKey: true, value: true, polarity: true,
      actorKey: true, category: true, severity: true, source: true, ruleKey: true, observedAt: true },
    orderBy: { observedAt: 'desc' }, take: NOISE_POLICY.maxRows + 1 });
  return { rows: rows.slice(0, NOISE_POLICY.maxRows) as SignalRow[], partial: rows.length > NOISE_POLICY.maxRows };
}

/** Dashboard endpoint body. Owner-scoped; never returns reply text or people. */
export async function prFeedbackStats(repositoryId: string, actorId: string) {
  const repository = await prisma.repository.findFirst({ where: { id: repositoryId, userId: actorId, isActive: true }, select: { id: true } });
  if (!repository) throw new LoopError(404, 'Repository unavailable');
  const { rows, partial } = await loadSignalRows(repositoryId);
  const ruleIds = [...new Set(rows.filter(r => r.source === 'RULES' && r.ruleKey).map(r => r.ruleKey!))];
  const rules = ruleIds.length ? await prisma.repositoryRule.findMany({ where: { repositoryId, id: { in: ruleIds } }, select: { id: true, name: true } }) : [];
  const { groups, summary } = summarizePrFeedback(rows, new Map(rules.map(r => [r.id, r.name.slice(0, 120)])));
  return { enabled: prFeedbackEnabledSafe(), policy: NOISE_POLICY, partial, groups, summary };
}
