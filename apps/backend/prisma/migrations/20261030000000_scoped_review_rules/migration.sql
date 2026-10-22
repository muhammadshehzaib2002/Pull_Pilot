-- Empty selectors preserve existing repository-wide rules.
ALTER TABLE "repository_rules"
  ADD COLUMN "include" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "exclude" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
