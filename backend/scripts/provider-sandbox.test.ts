// Requires the isolated loopback staging database with all migrations applied.
import assert from "node:assert/strict";
import { createHmac, randomUUID, randomBytes } from "node:crypto";
import { once } from "node:events";
import express from "express";
import cookieParser from "cookie-parser";
import nock from "nock";
import Stripe from "stripe";

async function main() {
  const db = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(db.hostname, "127.0.0.1");
  assert.equal(db.port, "59276");
  assert.equal(db.pathname, "/loop_n_looom_stage");
  const owner = randomUUID(),
    admin = randomUUID(),
    order = randomUUID(),
    id = randomUUID(),
    eventKey = randomUUID();
  const recipient =
    "1999" + String(Math.floor(Math.random() * 1e7)).padStart(7, "0");
  Object.assign(process.env, {
    NODE_ENV: "test",
    JWT_ACCESS_SECRET: randomBytes(32).toString("hex"),
    JWT_REFRESH_SECRET: randomBytes(32).toString("hex"),
    META_SANDBOX_ENABLED: "true",
    META_GRAPH_VERSION: "v23.0",
    META_TEST_PHONE_ID: "123",
    META_TEST_RECIPIENT: recipient,
    META_WHATSAPP_ACCESS_TOKEN: "test",
    META_APP_SECRET: "fixture",
    META_VERIFY_TOKEN: "fixture",
    STRIPE_SANDBOX_ENABLED: "true",
    STRIPE_SECRET_KEY: "sk_test_fixture",
    STRIPE_WEBHOOK_SECRET: "whsec_fixture",
    STRIPE_TEST_CUSTOMER_ID: owner,
    FRONTEND_URL: "http://localhost:3000",
  });
  const { prisma } = require("../src/lib/prisma");
  const { createAccessToken } = require("../src/utils/tokens");
  const app = express();
  app.use(cookieParser());
  app.use(
    "/stripe",
    require("../src/routes/stripeSandbox.routes").stripeSandbox,
  );
  app.use("/meta", require("../src/routes/metaSandbox.routes").metaSandbox);
  app.use("/orders", require("../src/routes/customerOrder.routes").default);
  app.use("/admin", express.json(), require("../src/routes/admin.routes").default);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const port = address.port;
  nock.disableNetConnect();
  nock.enableNetConnect("127.0.0.1");
  async function post(
    path: string,
    data: unknown,
    auth?: string,
    headers: Record<string, string> = {},
  ) {
    const res = await fetch("http://127.0.0.1:" + port + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...headers,
        ...(auth ? { cookie: "lnl_access_token=" + auth } : {}),
      },
      body: JSON.stringify(data),
    });
    return res.status;
  }
  const oc = createAccessToken(owner, "CUSTOMER"),
    ac = createAccessToken(admin, "ADMIN");
  try {
    for (const [uid, role] of [
      [owner, "CUSTOMER"],
      [admin, "ADMIN"],
    ])
      await prisma.user.create({
        data: {
          id: uid,
          role,
          emailVerifiedAt: new Date(),
          email: uid + "@example.invalid",
        },
      });
    await prisma.order.create({
      data: {
        id: order,
        userId: owner,
        orderNumber: "T-" + order,
        customerName: "Test",
        customerEmail: "test@example.invalid",
        customerPhone: "0000000",
        shippingRecipientName: "Test",
        shippingPhone: "0000000",
        shippingEmirate: "DUBAI",
        shippingArea: "Test",
        shippingCity: "Test",
        subtotal: 1,
        totalAmount: 1,
      },
    });
    await prisma.payment.create({
      data: { id, orderId: order, method: "VISA", amount: 1 },
    });
    const receipt = (token?: string, orderId = order) =>
      fetch(`http://127.0.0.1:${port}/orders/${orderId}/payments/${id}/receipt`, {
        headers: token ? { cookie: "lnl_access_token=" + token } : {},
      });
    assert.equal((await receipt()).status, 401);
    assert.equal((await receipt(oc)).status, 404);
    const path = "/stripe/payments/" + id;
    assert.equal(await post(path + "/session", {}, ac), 404);
    const api = nock("https://api.stripe.com"),
      cs = "cs_test_" + id;
    const gatewayPath = "/admin/payment-gateway";
    const activate = { accountId: "acct_fixture", enabled: true };
    assert.equal(await post(gatewayPath, activate), 401);
    assert.equal(await post(gatewayPath, activate, oc), 403);
    assert.equal(await post(path + "/session", {}, oc), 404);
    api.get("/v1/account").twice().reply(200, { id: "acct_fixture", charges_enabled: true });
    assert.equal(await post(gatewayPath, { ...activate, accountId: "acct_wrong" }, ac), 409);
    assert.equal(await post(gatewayPath, activate, ac), 200);
    const session = {
      id: cs,
      client_reference_id: id,
      livemode: false,
      status: "open",
      url: "https://checkout.stripe.com/test",
      currency: "aed",
      amount_total: 100,
      payment_intent: "pi_test",
    };
    api
      .post("/v1/checkout/sessions")
      .matchHeader("idempotency-key", "checkout-" + id)
      .reply(200, session);
    assert.equal(await post(path + "/session", {}, oc), 200);
    api.get("/v1/checkout/sessions/" + cs).reply(200, session);
    assert.equal(await post(path + "/session", {}, oc), 200);
    assert.equal(await post(gatewayPath, { ...activate, enabled: false }, ac), 200);
    assert.equal(await post(path + "/session", {}, oc), 404);
    console.log("PASS admin-only activation, mismatched account rejection and pause.");
    const stripe = new Stripe("sk_test_fixture");
    const event = {
      type: "checkout.session.completed",
      livemode: false,
      data: { object: { ...session, payment_status: "paid" } },
    };
    const signed = (data: unknown) => ({
      "stripe-signature": stripe.webhooks.generateTestHeaderString({
        payload: JSON.stringify(data),
        secret: "whsec_fixture",
      }),
    });
    const declined = {
      type: "payment_intent.payment_failed",
      livemode: false,
      data: { object: { id: "pi_test" } },
    };
    assert.equal(
      await post("/stripe/webhook", declined, undefined, signed(declined)),
      204,
    );
    assert.equal(
      (await prisma.payment.findUnique({ where: { id } })).status,
      "PENDING",
    );
    const wrong = {
      ...event,
      data: { object: { ...event.data.object, amount_total: 99 } },
    };
    assert.equal(
      await post("/stripe/webhook", wrong, undefined, signed(wrong)),
      400,
    );
    assert.equal(await post("/stripe/webhook", event), 400);
    assert.equal(
      await post("/stripe/webhook", event, undefined, signed(event)),
      204,
    );
    assert.equal(
      await post("/stripe/webhook", event, undefined, signed(event)),
      204,
    );
    assert.equal(
      await prisma.orderStatusHistory.count({
        where: { orderId: order, status: "PAID" },
      }),
      1,
    );
    api.get("/v1/checkout/sessions/" + cs).reply(200, session);
    api
      .post("/v1/refunds")
      .matchHeader("idempotency-key", "full-refund-" + id)
      .reply(200, { id: "re_test" });
    const refund = { id: "re_test", currency: "aed", amount: 100, status: "succeeded",
      payment_intent: "pi_test", metadata: { loop_payment_id: id } };
    api.get("/v1/refunds/re_test").reply(200, { ...refund, status: "pending" });
    assert.equal(await post(path + "/full-refund", {}, ac), 202);
    assert.equal((await prisma.payment.findUnique({ where: { id } })).status, "PAID");
    const refundCallback = { type: "refund.updated", livemode: false, data: { object: refund } };
    assert.equal(await post("/stripe/webhook", refundCallback), 400);
    for (const amount of [99, 100]) {
      api.get("/v1/refunds/re_test").reply(200, { ...refund, amount });
      api.get("/v1/checkout/sessions/" + cs).reply(200, session);
      assert.equal(await post("/stripe/webhook", refundCallback, undefined, signed(refundCallback)), amount === 100 ? 204 : 400);
    }
    assert.equal(await post("/stripe/webhook", refundCallback, undefined, signed(refundCallback)), 204);
    assert.equal(await post(path + "/full-refund", {}, ac), 204);
    assert.equal(await post(path + "/full-refund", {}, ac), 204);
    assert.equal(
      await prisma.orderStatusHistory.count({
        where: { orderId: order, status: "REFUNDED" },
      }),
      1,
    );
    console.log(
      "PASS Stripe session reuse, signature verification, duplicate event and full-refund replay.",
    );
    const ownerReceipt = await receipt(oc);
    assert.equal(ownerReceipt.status, 200);
    assert.match(ownerReceipt.headers.get("cache-control") ?? "", /no-store/);
    const document = await ownerReceipt.json();
    assert.equal(document.status, "REFUNDED");
    assert.equal(document.amount, "1.00");
    assert.equal(document.testPayment, true);
    assert.ok(document.paidAt && document.refundedAt);
    assert.equal((await receipt(ac)).status, 404);
    assert.equal((await receipt(oc, randomUUID())).status, 404);
    console.log("PASS pending, signed-out, wrong order and non-owner receipts withheld; full refund available to owner.");
    // Exercise a capture and its refund on opposite sides of midnight in Dubai.
    await prisma.payment.update({ where: { id }, data: {
      paidAt: new Date("2040-01-01T19:59:00Z"), refundedAt: new Date("2040-01-01T20:01:00Z"),
    } });
    const { ordersReport } = require("../src/services/adminMarketing.service");
    for (const [day, collected, refunded, net] of [["01", 1, 0, 1], ["02", 0, 1, -1]]) {
      const date = "2040-01-" + day;
      const report = await ordersReport({ from: date, to: date, page: 1, limit: 20 });
      const row = report.payments.find((r: {provider: string}) => r.provider === "stripe-sandbox");
      assert.deepEqual([row.currency, Number(row.collected), Number(row.refunded), Number(row.net)], ["AED", collected, refunded, net]);
    }
    console.log("PASS delayed full-refund callback, amount mismatch, replay, and refund activity across UAE midnight.");
    const failedOrder = randomUUID(),
      failedPayment = randomUUID();
    try {
      await prisma.order.create({
        data: {
          id: failedOrder,
          userId: owner,
          orderNumber: "T-" + failedOrder,
          customerName: "Test",
          customerEmail: "test@example.invalid",
          customerPhone: "0000000",
          shippingRecipientName: "Test",
          shippingPhone: "0000000",
          shippingEmirate: "DUBAI",
          shippingArea: "Test",
          shippingCity: "Test",
          subtotal: 1,
          totalAmount: 1,
        },
      });
      await prisma.payment.create({
        data: {
          id: failedPayment,
          orderId: failedOrder,
          method: "MASTERCARD",
          amount: 1,
          provider: "stripe-sandbox",
          providerPaymentId: "cs_test_" + failedPayment,
        },
      });
      const expired = {
        type: "checkout.session.expired",
        livemode: false,
        data: {
          object: {
            ...session,
            id: "cs_test_" + failedPayment,
            client_reference_id: failedPayment,
            payment_status: "unpaid",
          },
        },
      };
      assert.equal(
        await post("/stripe/webhook", expired, undefined, signed(expired)),
        204,
      );
      assert.equal(
        (await prisma.payment.findUnique({ where: { id: failedPayment } }))
          .status,
        "FAILED",
      );
    } finally {
      await prisma.order.deleteMany({ where: { id: failedOrder } });
    }
    console.log(
      "PASS wrong amount denied, declined attempt stays unpaid and expired session marks payment failed.",
    );
    const send = () => post("/meta/send", { eventKey }, ac);
    const callback = async (value: object) => {
      const payload = {
        object: "whatsapp_business_account",
        entry: [
          {
            changes: [
              {
                field: "messages",
                value: { metadata: { phone_number_id: "123" }, ...value },
              },
            ],
          },
        ],
      };
      return post("/meta/webhook", payload, undefined, {
        "x-hub-signature-256":
          "sha256=" +
          createHmac("sha256", "fixture")
            .update(JSON.stringify(payload))
            .digest("hex"),
      });
    };
    const consent = (cmd: string, time: string) =>
      callback({
        messages: [{ from: recipient, timestamp: time, text: { body: cmd } }],
      });
    assert.equal(await send(), 403);
    assert.equal(await consent("START", "10"), 200);
    const graph = nock("https://graph.facebook.com");
    graph.post("/v23.0/123/messages").reply(429, {});
    assert.equal(await send(), 503);
    assert.equal(await send(), 200);
    await prisma.sandboxWhatsAppSend.update({
      where: { eventKey },
      data: { updatedAt: new Date(Date.now() - 61000) },
    });
    graph
      .post("/v23.0/123/messages", {
        messaging_product: "whatsapp",
        to: recipient,
        type: "template",
        template: { name: "hello_world", language: { code: "en_US" } },
      })
      .reply(200, { messages: [{ id: eventKey }] });
    assert.equal(await send(), 202);
    assert.equal(await send(), 200);
    for (const status of ["delivered", "sent"])
      assert.equal(
        await callback({
          statuses: [{ id: eventKey, recipient_id: recipient, status }],
        }),
        200,
      );
    assert.equal(
      (await prisma.sandboxWhatsAppSend.findUnique({ where: { eventKey } }))
        .state,
      "delivered",
    );
    assert.equal(await consent("STOP", "11"), 200);
    assert.equal(await consent("START", "10"), 200);
    assert.equal(await send(), 403);
    assert.ok(nock.isDone());
    console.log(
      "PASS Meta template, consent, unsubscribe replay, throttled retry, deduplication and delivery callbacks.",
    );
  } finally {
    nock.cleanAll();
    nock.enableNetConnect();
    server.close();
    server.closeAllConnections();
    await prisma.paymentGateway.deleteMany({ where: { accountId: "acct_fixture" } });
    await prisma.auditLog.deleteMany({ where: { actorUserId: admin, entityType: "PaymentGateway" } });
    await prisma.sandboxWhatsAppSend.deleteMany({ where: { eventKey } });
    await prisma.sandboxWhatsAppConsent.deleteMany({ where: { recipient } });
    await prisma.order.deleteMany({ where: { id: order } });
    await prisma.user.deleteMany({ where: { id: { in: [owner, admin] } } });
    await prisma.$disconnect();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
