CREATE TABLE "review_checkpoints" (
  "analysisJobId" TEXT NOT NULL,
  "stage" TEXT NOT NULL,
  "state" TEXT NOT NULL CHECK ("state" IN ('STARTED', 'READY')),
  "encryptedData" TEXT,
  "iv" TEXT,
  "authTag" TEXT,
  "salt" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "review_checkpoints_pkey" PRIMARY KEY ("analysisJobId", "stage"),
  CONSTRAINT "review_checkpoints_analysisJobId_fkey" FOREIGN KEY ("analysisJobId")
    REFERENCES "analysis_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Claim receipts remain after payload cleanup; keep minute sweeps off those rows.
CREATE INDEX "review_checkpoints_live_payload_updated_idx"
  ON "review_checkpoints"("updatedAt") WHERE "encryptedData" IS NOT NULL;
