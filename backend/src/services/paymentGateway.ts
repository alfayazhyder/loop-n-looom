import { createHash } from "node:crypto";
import Stripe from "stripe";
import { prisma } from "../lib/prisma";
import { stripeSandboxEnabled } from "../config/stripeSandbox";

const provider = "stripe-sandbox";
function keyHash() {
  return createHash("sha256").update(process.env.STRIPE_SECRET_KEY ?? "").digest("hex");
}
export async function gatewayStatus() {
  const gateway = await prisma.paymentGateway.findUnique({ where: { provider } });
  const configured = stripeSandboxEnabled();
  return {
    configured,
    accountId: gateway?.accountId ?? "",
    enabled: configured && !!gateway?.enabled && gateway.keyHash === keyHash(),
  };
}
export async function mayStartCheckout(userId?: string | null) {
  return !!userId && userId === process.env.STRIPE_TEST_CUSTOMER_ID && (await gatewayStatus()).enabled;
}
export async function setGateway(actorUserId: string, accountId: string, enabled: boolean) {
  if (enabled) {
    if (!stripeSandboxEnabled()) return false;
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, { timeout: 10000, maxNetworkRetries: 1 });
    const account = await stripe.accounts.retrieveCurrent();
    if (account.id !== accountId || !account.charges_enabled) return false;
  }
  return prisma.$transaction(async tx => {
    if (enabled) {
      const data = { accountId, keyHash: keyHash(), enabled };
      await tx.paymentGateway.upsert({ where: { provider }, create: { provider, ...data }, update: data });
    } else {
      const result = await tx.paymentGateway.updateMany({ where: { provider, accountId }, data: { enabled } });
      if (!result.count) return false;
    }
    await tx.auditLog.create({ data: {
      actorUserId, entityType: "PaymentGateway", entityId: provider,
      action: enabled ? "ENABLE_TEST_CHECKOUT" : "DISABLE_TEST_CHECKOUT",
      details: { accountId },
    } });
    return true;
  });
}
