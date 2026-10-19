ALTER TYPE "AiProvider" ADD VALUE 'GROQ';

ALTER TABLE "vaults" ADD COLUMN "needsProviderConfirmation" BOOLEAN NOT NULL DEFAULT false;

-- GROK historically meant either xAI or Groq depending on deployment settings.
-- Do not guess which company's key is inside an authenticated ciphertext.
UPDATE "vaults" SET "needsProviderConfirmation" = true WHERE "provider" = 'GROK';
