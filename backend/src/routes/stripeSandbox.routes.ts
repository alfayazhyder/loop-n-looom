import { mayStartCheckout } from "../services/paymentGateway";
import { stripeSandboxEnabled } from "../config/stripeSandbox";
import express, { Router } from "express";
import Stripe from "stripe";
import { prisma } from "../lib/prisma";
import {
  requireAuth,
  type AuthenticatedRequest,
} from "../middleware/auth.middleware";
import { requireAdmin } from "../middleware/admin.middleware";
import {
  completeCustomerPayment,
  failCustomerPayment,
} from "../services/customerPayment.service";

const provider = "stripe-sandbox";
const accepted = new Set([
  "checkout.session.completed",
  "checkout.session.expired",
]);
function client() {
  return new Stripe(process.env.STRIPE_SECRET_KEY!, {
    maxNetworkRetries: 1,
    timeout: 15000,
  });
}
async function recordFullRefund(payment: { id: string; orderId: string }, current: Stripe.Refund) {
  await prisma.$transaction(async (tx) => {
    const updated = await tx.payment.updateMany({
      where: { id: payment.id, status: "PAID", providerRefundId: current.id },
      data: { status: "REFUNDED", refundedAt: new Date() },
    });
    if (!updated.count) return;
    await tx.order.update({
      where: { id: payment.orderId },
      data: { status: "REFUNDED" },
    });
    await tx.orderStatusHistory.create({
      data: {
        orderId: payment.orderId,
        status: "REFUNDED",
        note: "Sandbox full refund " + current.id,
      },
    });
  });
}

export const stripeSandbox = Router();
stripeSandbox.use((_req, res, next) => {
  if (!stripeSandboxEnabled()) {
    res.sendStatus(404);
    return;
  }
  res.set("Cache-Control", "no-store");
  next();
});

stripeSandbox.get("/access", requireAuth, async (req: AuthenticatedRequest, res) => {
  res.json({ enabled: await mayStartCheckout(req.user?.id) });
});

stripeSandbox.post(
  "/payments/:id/session",
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    if (!req.user || !await mayStartCheckout(req.user.id)) {
      res.sendStatus(404);
      return;
    }
    const id = String(req.params.id);
    const payment = await prisma.payment.findFirst({
      where: { id, order: { userId: req.user.id } },
      include: { order: true },
    });
    if (!payment) {
      res.sendStatus(404);
      return;
    }
    if (
      payment.status !== "PENDING" ||
      payment.order.status !== "PENDING_PAYMENT" ||
      payment.currency !== "AED" ||
      !payment.amount.equals(payment.order.totalAmount) ||
      !payment.amount.isPositive() ||
      (payment.provider && payment.provider !== provider)
    ) {
      res.sendStatus(409);
      return;
    }
    const stripe = client();
    try {
      if (payment.providerPaymentId) {
        const session = await stripe.checkout.sessions.retrieve(
          payment.providerPaymentId,
        );
        if (session.status !== "open" || session.livemode || !session.url) {
          res.sendStatus(409);
          return;
        }
        res.json({ url: session.url });
        return;
      }
      // Bound retries to Stripe's idempotency retention even if a response is lost.
      if (Date.now() - payment.createdAt.getTime() > 23 * 3600000) {
        res.sendStatus(409);
        return;
      }
      const locked = await prisma.payment.updateMany({
        where: {
          id,
          status: "PENDING",
          OR: [{ provider: null }, { provider }],
        },
        data: { provider },
      });
      if (!locked.count) {
        res.sendStatus(409);
        return;
      }
      const returnUrl = new URL(
        "/orders/" + payment.orderId,
        process.env.FRONTEND_URL,
      ).href;
      const session = await stripe.checkout.sessions.create(
        {
          mode: "payment",
          allowed_payment_method_types: ["card"],
          client_reference_id: id,
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: "aed",
                unit_amount: payment.amount.times(100).toNumber(),
                product_data: {
                  name: "Staging order " + payment.order.orderNumber,
                },
              },
            },
          ],
          success_url: returnUrl,
          cancel_url: returnUrl,
        },
        { idempotencyKey: "checkout-" + id },
      );
      if (session.livemode || !session.url) {
        res.sendStatus(502);
        return;
      }
      await prisma.payment.update({
        where: { id },
        data: { providerPaymentId: session.id },
      });
      res.json({ url: session.url });
    } catch {
      res.sendStatus(502);
    }
  },
);

stripeSandbox.post(
  "/webhook",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    const stripe = client();
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(
        req.body,
        req.get("stripe-signature") ?? "",
        process.env.STRIPE_WEBHOOK_SECRET!,
      );
    } catch {
      res.sendStatus(400);
      return;
    }
    if (event.livemode) {
      res.sendStatus(400);
      return;
    }
    if (event.type === "refund.updated" || event.type === "refund.created" || event.type === "refund.failed") {
      const refund = event.data.object;
      const paymentId = refund.metadata?.loop_payment_id;
      if (!paymentId) { res.sendStatus(204); return; }
      try {
        const payment = await prisma.payment.findFirst({
          where: { id: paymentId, provider, order: { userId: process.env.STRIPE_TEST_CUSTOMER_ID } },
        });
        if (!payment) { res.sendStatus(204); return; }
        // Stripe can deliver the callback before the refund creation response reaches us.
        if (!payment.providerRefundId) { res.sendStatus(503); return; }
        if (payment.providerRefundId !== refund.id || !payment.providerPaymentId) { res.sendStatus(400); return; }
        if (payment.status === "REFUNDED") { res.sendStatus(204); return; }
        const current = await stripe.refunds.retrieve(refund.id);
        const session = await stripe.checkout.sessions.retrieve(payment.providerPaymentId);
        if (session.livemode || typeof session.payment_intent !== "string" ||
            current.payment_intent !== session.payment_intent || current.currency !== "aed" ||
            current.amount !== payment.amount.times(100).toNumber() || current.amount !== session.amount_total) {
          res.sendStatus(400); return;
        }
        if (current.status === "succeeded") await recordFullRefund(payment, current);
        res.sendStatus(204);
      } catch { res.sendStatus(503); }
      return;
    }
    if (!accepted.has(event.type)) {
      res.sendStatus(204);
      return;
    }
    const session = event.data.object as Stripe.Checkout.Session;
    if (!session.client_reference_id) {
      res.sendStatus(204);
      return;
    }
    const payment = await prisma.payment.findFirst({
      where: {
        id: session.client_reference_id,
        provider,
        order: { userId: process.env.STRIPE_TEST_CUSTOMER_ID },
      },
    });
    if (!payment) {
      res.sendStatus(204);
      return;
    }
    if (!payment.providerPaymentId) {
      res.sendStatus(503);
      return;
    }
    if (
      session.livemode ||
      payment.providerPaymentId !== session.id ||
      session.currency !== "aed" ||
      session.amount_total !== payment.amount.times(100).toNumber()
    ) {
      res.sendStatus(400);
      return;
    }
    const identity = { provider, providerPaymentId: session.id };
    try {
      if (
        session.payment_status === "paid" &&
        event.type === "checkout.session.completed" &&
        !["PAID", "REFUNDED"].includes(payment.status)
      )
        await completeCustomerPayment(payment.id, identity);
      if (
        event.type === "checkout.session.expired" &&
        payment.status === "PENDING"
      )
        await failCustomerPayment(
          payment.id,
          identity,
          "Sandbox Checkout session expired.",
        );
      res.sendStatus(204);
    } catch {
      res.sendStatus(503);
    }
  },
);

stripeSandbox.post(
  "/payments/:id/full-refund",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    const payment = await prisma.payment.findFirst({
      where: {
        id: String(req.params.id),
        provider,
        order: { userId: process.env.STRIPE_TEST_CUSTOMER_ID },
      },
    });
    if (!payment?.providerPaymentId) {
      res.sendStatus(404);
      return;
    }
    if (payment.status === "REFUNDED") {
      res.sendStatus(204);
      return;
    }
    if (payment.status !== "PAID") {
      res.sendStatus(409);
      return;
    }
    try {
      const stripe = client();
      const session = await stripe.checkout.sessions.retrieve(
        payment.providerPaymentId,
      );
      if (
        session.livemode ||
        typeof session.payment_intent !== "string" ||
        session.amount_total !== payment.amount.times(100).toNumber()
      ) {
        res.sendStatus(409);
        return;
      }
      let refundId = payment.providerRefundId;
      if (!refundId) {
        const refund = await stripe.refunds.create(
          { payment_intent: session.payment_intent, metadata: { loop_payment_id: payment.id } },
          { idempotencyKey: "full-refund-" + payment.id },
        );
        refundId = refund.id;
        await prisma.payment.update({ where: { id: payment.id }, data: { providerRefundId: refundId } });
      }
      const current = await stripe.refunds.retrieve(refundId);
      if (current.status !== "succeeded") {
        res
          .status(
            current.status === "failed" || current.status === "canceled"
              ? 409
              : 202,
          )
          .json({ status: current.status });
        return;
      }
      if (
        current.payment_intent !== session.payment_intent ||
        current.amount !== session.amount_total ||
        current.currency !== "aed"
      ) {
        res.sendStatus(409);
        return;
      }
      await recordFullRefund(payment, current);
      res.sendStatus(204);
    } catch {
      res.sendStatus(502);
    }
  },
);
