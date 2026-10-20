CREATE TABLE "quota_notices" (
    "githubRepoId" BIGINT NOT NULL,
    "pullNumber" INTEGER NOT NULL,
    "billingMonth" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quota_notices_pkey" PRIMARY KEY ("githubRepoId", "pullNumber", "billingMonth")
);
