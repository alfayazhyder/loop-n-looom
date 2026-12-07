ALTER TABLE "payments" ADD COLUMN "providerRefundId" TEXT;
CREATE UNIQUE INDEX "payments_providerRefundId_key" ON "payments"("providerRefundId");
