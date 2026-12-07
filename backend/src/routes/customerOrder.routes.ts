import { Router } from "express";
import { prisma } from "../lib/prisma";
import type { AuthenticatedRequest } from "../middleware/auth.middleware";
import {
  rateLimit,
} from "express-rate-limit";

import {
  getOrderDetail,
  listOrders,
  trackOrder,
} from "../controllers/customerOrder.controller";

import { reviewCustomerQc } from "../controllers/customerQcReview.controller";
import {customerPrivateQcMediaRouter} from "./privateQcMedia.routes";

import {
  optionalAuth,
  requireAuth,
} from "../middleware/auth.middleware";

const customerOrderRouter =
  Router();

const publicOrderTrackingRouter =
  Router();

const trackingRateLimiter =
  rateLimit({
    windowMs:
      15 * 60 * 1000,

    limit: 20,

    standardHeaders:
      "draft-8",

    legacyHeaders:
      false,

    message: {
      message:
        "Too many order tracking requests. Please wait and try again.",
    },
  });

customerOrderRouter.get(
  "/",
  requireAuth,
  listOrders,
);

customerOrderRouter.use(customerPrivateQcMediaRouter);

const qcReviewLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { message: "Too many quality review attempts." },
});

customerOrderRouter.post(
  "/:orderId/qc-review",
  qcReviewLimiter,
  requireAuth,
  reviewCustomerQc,
);

customerOrderRouter.get("/:orderId/payments/:paymentId/receipt", requireAuth, async (req: AuthenticatedRequest, res) => {
  res.set("Cache-Control", "private, no-store");
  const payment = await prisma.payment.findFirst({
    where: {
      id: String(req.params.paymentId), orderId: String(req.params.orderId),
      order: { userId: req.user!.id }, paidAt: { not: null },
      status: { in: ["PAID", "REFUNDED", "PARTIALLY_REFUNDED"] },
    },
    select: {
      id: true, status: true, provider: true, amount: true, currency: true, method: true,
      paidAt: true, refundedAt: true, order: { select: { orderNumber: true } },
    },
  });
  if (!payment) { res.status(404).json({ message: "Payment receipt unavailable." }); return; }
  res.json({
    reference: payment.id, orderNumber: payment.order.orderNumber, status: payment.status,
    amount: payment.amount.toFixed(2), currency: payment.currency, method: payment.method,
    paidAt: payment.paidAt, refundedAt: payment.refundedAt,
    testPayment: process.env.NODE_ENV !== "production" ||
      payment.provider === "stripe-sandbox" || payment.provider === "development-simulator",
  });
});

customerOrderRouter.get(
  "/:orderId",
  requireAuth,
  getOrderDetail,
);

publicOrderTrackingRouter.get(
  "/track",
  trackingRateLimiter,
  optionalAuth,
  trackOrder,
);

export {
  publicOrderTrackingRouter,
};

export default customerOrderRouter;
