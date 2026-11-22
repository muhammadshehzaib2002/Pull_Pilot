-- PR feedback learning: reactions, review-thread state, plain replies and the
-- later-commit outcome of comments Pull Pilot posted. Additive only.
CREATE TYPE "PrFeedbackSignalType" AS ENUM ('REACTION', 'THREAD', 'REPLY', 'ADDRESSED');

CREATE TABLE "pr_feedback_signals" (
  "id" TEXT NOT NULL,
  "repositoryId" TEXT NOT NULL,
  "analysisJobId" TEXT NOT NULL,
  "deliveryId" TEXT NOT NULL,
  "occurrenceId" TEXT,
  "findingKey" TEXT,
  "commentKind" TEXT NOT NULL,
  "prNumber" INTEGER NOT NULL,
  "signalType" "PrFeedbackSignalType" NOT NULL,
  "signalKey" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "polarity" TEXT NOT NULL,
  "actorKey" TEXT,
  "category" "FindingCategory",
  "severity" "FindingSeverity",
  "source" TEXT,
  "ruleKey" TEXT,
  "fingerprint" TEXT,
  "evaluatedSha" TEXT,
  "observedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "pr_feedback_signals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pr_feedback_signals_deliveryId_signalKey_key" ON "pr_feedback_signals"("deliveryId", "signalKey");
CREATE INDEX "pr_feedback_signals_repositoryId_observedAt_idx" ON "pr_feedback_signals"("repositoryId", "observedAt");
CREATE INDEX "pr_feedback_signals_analysisJobId_idx" ON "pr_feedback_signals"("analysisJobId");

ALTER TABLE "pr_feedback_signals" ADD CONSTRAINT "pr_feedback_signals_repositoryId_fkey"
  FOREIGN KEY ("repositoryId") REFERENCES "repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pr_feedback_signals" ADD CONSTRAINT "pr_feedback_signals_analysisJobId_fkey"
  FOREIGN KEY ("analysisJobId") REFERENCES "analysis_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pr_feedback_signals" ADD CONSTRAINT "pr_feedback_signals_deliveryId_fkey"
  FOREIGN KEY ("deliveryId") REFERENCES "comment_deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pr_feedback_signals" ADD CONSTRAINT "pr_feedback_signals_occurrenceId_fkey"
  FOREIGN KEY ("occurrenceId") REFERENCES "finding_occurrences"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "pr_feedback_syncs" (
  "id" TEXT NOT NULL,
  "repositoryId" TEXT NOT NULL,
  "prNumber" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "refreshes" INTEGER NOT NULL DEFAULT 0,
  "claimToken" TEXT,
  "claimExpiresAt" TIMESTAMP(3),
  "lastSyncedAt" TIMESTAMP(3),
  "lastResult" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "pr_feedback_syncs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pr_feedback_syncs_repositoryId_prNumber_key" ON "pr_feedback_syncs"("repositoryId", "prNumber");
CREATE INDEX "pr_feedback_syncs_dueAt_idx" ON "pr_feedback_syncs"("dueAt");

ALTER TABLE "pr_feedback_syncs" ADD CONSTRAINT "pr_feedback_syncs_repositoryId_fkey"
  FOREIGN KEY ("repositoryId") REFERENCES "repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;
