import prisma from '../../config/prisma';
import { updateFeedback, FeedbackConflictError } from '../historical/feedback.service';
import type { ChatRejectionReason } from './prompt';

export type ChatFeedbackOutcome = 'RECORDED' | 'ALREADY_RECORDED' | 'UNAVAILABLE';

const REASON_LABEL: Record<ChatRejectionReason, string> = {
  FALSE_POSITIVE: 'a false positive', DUPLICATE: 'a duplicate', INTENDED_BEHAVIOR: 'intended behaviour',
  OUT_OF_SCOPE: 'out of scope', STYLE_PREFERENCE: 'a style preference', OTHER: 'not useful',
};
export const rejectionLabel = (reason: ChatRejectionReason) => REASON_LABEL[reason];

/**
 * Records "this finding is wrong / not useful" through the existing History-page
 * feedback service, so later reviews see it exactly like dashboard feedback.
 *
 * The feedback service authorizes writes as the repository owner (its tenant
 * boundary). The chat requester was verified by the caller against GitHub as a
 * collaborator with write access; their GitHub login is kept in the note.
 */
export async function recordChatFeedback(input: {
  repositoryId: string; ownerUserId: string; analysisJobId: string; findingKey: string;
  reason: ChatRejectionReason; requesterLogin: string; prNumber: number;
}): Promise<ChatFeedbackOutcome> {
  const occurrence = await prisma.findingOccurrence.findFirst({
    where: { repositoryId: input.repositoryId, analysisJobId: input.analysisJobId, findingKey: input.findingKey, superseded: false },
    include: { feedback: true },
  });
  if (!occurrence) return 'UNAVAILABLE';
  if (occurrence.feedback?.disposition === 'REJECTED' && occurrence.feedback.rejectionReason === input.reason) return 'ALREADY_RECORDED';
  const login = /^[A-Za-z0-9-]{1,39}$/.test(input.requesterLogin) ? input.requesterLogin : 'unknown';
  const note = `Marked as ${REASON_LABEL[input.reason]} by GitHub user ${login} in a Pull Pilot chat reply on PR #${input.prNumber}.`;
  const save = (expectedRevision: number) => updateFeedback({ occurrenceId: occurrence.id, actorId: input.ownerUserId,
    disposition: 'REJECTED', rejectionReason: input.reason, note, expectedRevision });
  try {
    await save(occurrence.feedback?.revision ?? 0);
    return 'RECORDED';
  } catch (error) {
    if (!(error instanceof FeedbackConflictError)) return 'UNAVAILABLE';
    // Someone changed it meanwhile (the dashboard or another chat). Apply once on top of the latest revision.
    try { await save(error.currentRevision); return 'RECORDED'; } catch { return 'UNAVAILABLE'; }
  }
}
