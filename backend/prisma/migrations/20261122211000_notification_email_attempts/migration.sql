ALTER TABLE "notifications"
    ADD COLUMN "emailAttempts" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "emailClaimedAt" TIMESTAMP(3),
    ADD COLUMN "emailRetryAt" TIMESTAMP(3);
