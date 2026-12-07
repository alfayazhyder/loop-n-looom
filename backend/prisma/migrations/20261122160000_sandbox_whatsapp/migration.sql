CREATE TABLE "sandbox_whatsapp_consent" (
  "recipient" TEXT PRIMARY KEY, "optedInAt" TIMESTAMP(3), "optedOutAt" TIMESTAMP(3)
);
CREATE TABLE "sandbox_whatsapp_sends" (
  "eventKey" TEXT PRIMARY KEY, "recipient" TEXT NOT NULL, "state" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 1, "providerId" TEXT UNIQUE, "updatedAt" TIMESTAMP(3) NOT NULL
);
