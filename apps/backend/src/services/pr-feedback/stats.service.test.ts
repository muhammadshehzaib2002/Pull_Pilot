import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db } = vi.hoisted(() => ({ db: {
  repository: { findFirst: vi.fn(), findUnique: vi.fn() },
  prFeedbackSignal: { findMany: vi.fn() },
  repositoryRule: { findMany: vi.fn() },
} as any }));
vi.mock('../../config/prisma', () => ({ default: db }));

import { NOISE_POLICY, prFeedbackStats, summarizePrFeedback, type SignalRow } from './stats.service';
import { buildPrFeedbackContext, combineFeedbackContext, promptEligible, retrievePrFeedbackContext } from './context';
import { LoopError } from '../feedback-loop/workflow.service';

let seq = 0;
const at = (n: number) => new Date(Date.UTC(2026, 10, 1, 0, n));
function finding(over: Partial<SignalRow> = {}) {
  const deliveryId = `d${++seq}`;
  const base = { deliveryId, analysisJobId: 'job', commentKind: 'INLINE', category: 'STYLE', severity: 'LOW', source: 'LLM', ruleKey: null, ...over };
  const sig = (signalType: string, signalKey: string, value: string, polarity = 'NEUTRAL', actorKey: string | null = null, minute = 0): SignalRow =>
    ({ ...base, signalType, signalKey, value, polarity, actorKey, observedAt: at(minute) } as SignalRow);
  return { sig, deliveryId };
}
const rejectedStyle = (n: number, over: Partial<SignalRow> = {}) => Array.from({ length: n }, () => {
  const f = finding(over);
  return [f.sig('REPLY', 'reply:1', 'REJECTED', 'NEGATIVE', 'a'), f.sig('ADDRESSED', 'addressed', 'NOT_ADDRESSED')];
}).flat();

beforeEach(() => { vi.clearAllMocks(); seq = 0; });

describe('PR feedback aggregation', () => {
  it('counts one verdict per finding comment, not per reaction', () => {
    const f = finding();
    const rows = [
      f.sig('REACTION', 'reaction:a:THUMBS_UP', 'THUMBS_UP', 'POSITIVE', 'a'),
      f.sig('REACTION', 'reaction:a:HEART', 'HEART', 'POSITIVE', 'a'),
      f.sig('REACTION', 'reaction:b:THUMBS_UP', 'THUMBS_UP', 'POSITIVE', 'b'),
      f.sig('REACTION', 'reaction:c:THUMBS_DOWN', 'THUMBS_DOWN', 'NEGATIVE', 'c'),
      f.sig('THREAD', 'thread', 'RESOLVED'),
      f.sig('ADDRESSED', 'addressed', 'ADDRESSED', 'POSITIVE'),
    ];
    const [group] = summarizePrFeedback(rows).groups;
    expect(group).toMatchObject({ key: 'category:LLM:STYLE', findings: 1, thumbsUp: 2, thumbsDown: 1, resolved: 1,
      accepted: 1, rejected: 0, decided: 1, addressed: 1, addressedRate: 1, rejectRate: 0, noisy: false });
  });

  it('lets the latest decisive reply override reactions and ignores unclear replies', () => {
    const f = finding();
    const [group] = summarizePrFeedback([
      f.sig('REACTION', 'reaction:a:THUMBS_UP', 'THUMBS_UP', 'POSITIVE', 'a'),
      f.sig('REPLY', 'reply:1', 'ACCEPTED', 'POSITIVE', 'a', 1),
      f.sig('REPLY', 'reply:2', 'REJECTED', 'NEGATIVE', 'b', 5),
      f.sig('REPLY', 'reply:3', 'UNCLEAR', 'NEUTRAL', 'c', 9),
    ]).groups;
    expect(group).toMatchObject({ accepted: 0, rejected: 1 });
  });

  it('flags a noisy rule with a suggestion only, naming the rule', () => {
    const rows = rejectedStyle(6, { source: 'RULES', ruleKey: 'rule-1', category: 'MAINTAINABILITY' });
    const [group] = summarizePrFeedback(rows, new Map([['rule-1', 'No TODO comments']])).groups;
    expect(group).toMatchObject({ kind: 'RULE', label: 'Rule: No TODO comments', rejected: 6, rejectRate: 1, noisy: true,
      reasons: ['HIGH_REJECT_RATE'] });
    expect(group.suggestion).toMatch(/Consider turning off or narrowing the repository rule "No TODO comments".*Nothing changes until you do/);
  });

  it('flags a low addressed rate independently of replies', () => {
    const rows = Array.from({ length: 10 }, () => finding({ category: 'PERFORMANCE' }).sig('ADDRESSED', 'addressed', 'NOT_ADDRESSED'));
    const [group] = summarizePrFeedback(rows).groups;
    expect(group).toMatchObject({ addressedRate: 0, reasons: ['LOW_ADDRESSED_RATE'], noisy: true });
    expect(group.suggestion).toMatch(/min_severity/);
  });

  it('does not flag thin evidence', () => {
    const [group] = summarizePrFeedback(rejectedStyle(NOISE_POLICY.minDecided - 1)).groups;
    expect(group.noisy).toBe(false);
    expect(group.suggestion).toBeNull();
  });

  it('never suggests turning off a security check', () => {
    const groups = summarizePrFeedback([
      ...rejectedStyle(6, { category: 'SECURITY' }),
      ...rejectedStyle(6, { source: 'SAST', ruleKey: 'sql-injection', category: 'SECURITY' }),
      ...rejectedStyle(6, { commentKind: 'PLEASE_CHECK', category: 'SECURITY' }),
    ]).groups;
    expect(groups.map(g => g.key).sort()).toEqual(['category:LLM:SECURITY', 'please-check:SECURITY', 'probe:SAST:sql-injection']);
    for (const g of groups) {
      expect(g.security).toBe(true);
      expect(g.suggestion).toMatch(/never turns security checks off/);
    }
  });

  it('reports summary comment reactions separately and unknown addressed values', () => {
    const s = finding({ commentKind: 'SUMMARY', category: null, source: null });
    const f = finding();
    const out = summarizePrFeedback([s.sig('REACTION', 'reaction:a:THUMBS_UP', 'THUMBS_UP', 'POSITIVE', 'a'),
      s.sig('REACTION', 'reaction:b:THUMBS_DOWN', 'THUMBS_DOWN', 'NEGATIVE', 'b'), f.sig('ADDRESSED', 'addressed', 'UNKNOWN'),
      finding().sig('ADDRESSED', 'addressed', 'OUTDATED')]);
    expect(out.summary).toEqual({ comments: 1, thumbsUp: 1, thumbsDown: 1 });
    expect(out.groups[0]).toMatchObject({ unknown: 1, outdated: 1, addressedRate: null });
  });
});

describe('dashboard endpoint', () => {
  it('is scoped to the owner of an active repository', async () => {
    db.repository.findFirst.mockResolvedValueOnce(null);
    await expect(prFeedbackStats('repo', 'intruder')).rejects.toEqual(new LoopError(404, 'Repository unavailable'));
    expect(db.repository.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'repo', userId: 'intruder', isActive: true } }));
    expect(db.prFeedbackSignal.findMany).not.toHaveBeenCalled();
  });
  it('returns bounded groups with rule names and the policy', async () => {
    db.repository.findFirst.mockResolvedValueOnce({ id: 'repo' });
    db.prFeedbackSignal.findMany.mockResolvedValueOnce(rejectedStyle(6, { source: 'RULES', ruleKey: 'r1' }));
    db.repositoryRule.findMany.mockResolvedValueOnce([{ id: 'r1', name: 'Rule one' }]);
    const out = await prFeedbackStats('repo', 'owner');
    expect(db.prFeedbackSignal.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: NOISE_POLICY.maxRows + 1 }));
    expect(db.repositoryRule.findMany).toHaveBeenCalledWith({ where: { repositoryId: 'repo', id: { in: ['r1'] } }, select: { id: true, name: true } });
    expect(out).toMatchObject({ enabled: true, partial: false, groups: [{ label: 'Rule: Rule one', noisy: true }] });
  });
});

describe('feedback adaptation input', () => {
  const groups = () => summarizePrFeedback([
    ...rejectedStyle(6),
    ...rejectedStyle(6, { category: 'SECURITY' }),
    ...rejectedStyle(6, { commentKind: 'PLEASE_CHECK', category: 'SECURITY' }),
    ...rejectedStyle(6, { source: 'SECRETS', ruleKey: 'aws-key', category: 'SECURITY' }),
    ...rejectedStyle(6, { source: 'RULES', ruleKey: 'r1', category: 'STYLE' }),
  ]).groups;

  it('supplies only rejected non-security model categories, as bounded counts', () => {
    const context = buildPrFeedbackContext(groups())!;
    expect(context.suppliedGroups).toEqual(['category:LLM:STYLE']);
    expect(context.serializedContext).toContain('UNTRUSTED PR FEEDBACK STATISTICS');
    expect(context.serializedContext).toContain('"category":"STYLE","rejected":6,"reviewed":6,"addressedRate":0');
    expect(context.serializedContext).toMatch(/Never drop, soften or downgrade a security finding/);
    expect(context.serializedContext).not.toMatch(/"category":"SECURITY"/);
    expect(context.serializedContext.length).toBeLessThanOrEqual(1500);
  });

  it('never makes a security finding eligible, however often it was rejected', () => {
    for (const g of groups().filter(g => g.security)) expect(promptEligible(g)).toBe(false);
    expect(buildPrFeedbackContext(groups().filter(g => g.security))).toBeNull();
  });

  it('requires the existing adaptation opt-in and honours the .aipr.yml opt-out', async () => {
    db.repository.findUnique.mockResolvedValue({ isActive: true, feedbackAdaptationEnabled: false });
    expect(await retrievePrFeedbackContext('repo', {})).toBeNull();
    expect(db.prFeedbackSignal.findMany).not.toHaveBeenCalled();
    expect(await retrievePrFeedbackContext('repo', { pr_feedback: false })).toBeNull();
    db.repository.findUnique.mockResolvedValue({ isActive: true, feedbackAdaptationEnabled: true });
    db.prFeedbackSignal.findMany.mockResolvedValueOnce(rejectedStyle(6));
    expect(await retrievePrFeedbackContext('repo', {})).toMatchObject({ suppliedGroups: ['category:LLM:STYLE'] });
    expect(await retrievePrFeedbackContext('repo', { pr_feedback: false })).toBeNull();
  });

  it('degrades to no context on partial evidence or a database failure', async () => {
    db.repository.findUnique.mockResolvedValue({ isActive: true, feedbackAdaptationEnabled: true });
    db.prFeedbackSignal.findMany.mockResolvedValueOnce(Array.from({ length: NOISE_POLICY.maxRows + 1 }, () => rejectedStyle(1)[0]));
    expect(await retrievePrFeedbackContext('repo', {})).toBeNull();
    db.prFeedbackSignal.findMany.mockRejectedValueOnce(new Error('down'));
    expect(await retrievePrFeedbackContext('repo', {})).toBeNull();
  });

  it('combines with the existing adaptation text within the 4000-character slot', () => {
    expect(combineFeedbackContext(undefined, undefined)).toBeUndefined();
    expect(combineFeedbackContext('A', undefined)).toBe('A');
    expect(combineFeedbackContext(undefined, 'B')).toBe('B');
    expect(combineFeedbackContext('A', 'B')).toBe('A\nB');
    expect(combineFeedbackContext('A'.repeat(3900), 'B'.repeat(200))).toBe('A'.repeat(3900));
  });
});
