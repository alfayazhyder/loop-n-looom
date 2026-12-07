CREATE TABLE "PaymentGateway" (
  "provider" TEXT PRIMARY KEY,
  "accountId" TEXT NOT NULL,
  "keyHash" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT FALSE,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
