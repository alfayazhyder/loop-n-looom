import { createHmac, timingSafeEqual } from "node:crypto";
import express, { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth.middleware";
import { requireAdmin } from "../middleware/admin.middleware";

export const metaSandbox = Router();
metaSandbox.use((_req, res, next) => {
  const e = process.env;
  if (
    e.NODE_ENV === "production" ||
    e.META_SANDBOX_ENABLED !== "true" ||
    !e.META_WHATSAPP_ACCESS_TOKEN ||
    !e.META_APP_SECRET ||
    !e.META_VERIFY_TOKEN ||
    !/^\d+$/.test(e.META_TEST_PHONE_ID ?? "") ||
    !/^\d{7,15}$/.test(e.META_TEST_RECIPIENT ?? "") ||
    !/^v\d+\.0$/.test(e.META_GRAPH_VERSION ?? "")
  ) {
    res.sendStatus(404);
    return;
  }
  next();
});
metaSandbox.get("/webhook", (req, res) => {
  if (
    req.query["hub.mode"] !== "subscribe" ||
    req.query["hub.verify_token"] !== process.env.META_VERIFY_TOKEN ||
    typeof req.query["hub.challenge"] !== "string"
  ) {
    res.sendStatus(403);
    return;
  }
  res.type("text/plain").send(req.query["hub.challenge"]);
});
const change = z.object({
  field: z.string(),
  value: z.object({
    metadata: z.object({ phone_number_id: z.string() }),
    messages: z
      .array(
        z.object({
          from: z.string(),
          timestamp: z.string().regex(/^\d+$/),
          text: z.object({ body: z.string() }).optional(),
        }),
      )
      .optional(),
    statuses: z
      .array(
        z.object({
          id: z.string(),
          recipient_id: z.string(),
          status: z.string(),
        }),
      )
      .optional(),
  }),
});
metaSandbox.post(
  "/webhook",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    if (!Buffer.isBuffer(req.body)) {
      res.sendStatus(400);
      return;
    }
    const expected = createHmac("sha256", process.env.META_APP_SECRET!)
      .update(req.body)
      .digest();
    const header = req.get("x-hub-signature-256") ?? "";
    if (
      !/^sha256=[\da-f]{64}$/.test(header) ||
      !timingSafeEqual(expected, Buffer.from(header.slice(7), "hex"))
    ) {
      res.sendStatus(403);
      return;
    }
    const schema = z.object({
      object: z.literal("whatsapp_business_account"),
      entry: z.array(z.object({ changes: z.array(change) })),
    });
    let parsed;
    try {
      parsed = schema.parse(JSON.parse(req.body.toString()));
    } catch {
      res.sendStatus(400);
      return;
    }
    const recipient = process.env.META_TEST_RECIPIENT!;
    for (const entry of parsed.entry)
      for (const { field, value } of entry.changes) {
        if (
          field !== "messages" ||
          value.metadata.phone_number_id !== process.env.META_TEST_PHONE_ID
        )
          continue;
        for (const m of value.messages ?? []) {
          const word = m.text?.body.trim().toUpperCase();
          if (m.from !== recipient || (word !== "START" && word !== "STOP"))
            continue;
          const at = new Date(Number(m.timestamp) * 1000);
          if (!Number.isFinite(at.getTime())) continue;
          await prisma.sandboxWhatsAppConsent.upsert({
            where: { recipient },
            create: { recipient },
            update: {},
          });
          // Keep the newest timestamp of each kind. STOP wins ties and replayed START is harmless.
          const key = word === "START" ? "optedInAt" : "optedOutAt";
          await prisma.sandboxWhatsAppConsent.updateMany({
            where: { recipient, OR: [{ [key]: null }, { [key]: { lt: at } }] },
            data: { [key]: at },
          });
        }
        for (const status of value.statuses ?? []) {
          if (status.recipient_id !== recipient) continue;
          const from: Record<string, string[]> = {
            sent: ["accepted"],
            delivered: ["accepted", "sent"],
            read: ["accepted", "sent", "delivered"],
            failed: ["accepted", "sent"],
          };
          if (!Object.hasOwn(from, status.status)) continue;
          const updated = await prisma.sandboxWhatsAppSend.updateMany({
            where: {
              providerId: status.id,
              recipient,
              state: { in: from[status.status] },
            },
            data: { state: status.status },
          });
          if (
            !updated.count &&
            !(await prisma.sandboxWhatsAppSend.findUnique({
              where: { providerId: status.id },
            }))
          ) {
            res.sendStatus(503);
            return;
          }
        }
      }
    res.sendStatus(200);
  },
);
metaSandbox.post(
  "/send",
  requireAuth,
  requireAdmin,
  express.json(),
  async (req, res) => {
    const parsed = z
      .object({ eventKey: z.string().uuid() })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) {
      res.sendStatus(400);
      return;
    }
    const { eventKey } = parsed.data,
      recipient = process.env.META_TEST_RECIPIENT!;
    const claim = await prisma.$transaction(async (tx) => {
      const consent = await tx.sandboxWhatsAppConsent.findUnique({
        where: { recipient },
      });
      if (
        !consent?.optedInAt ||
        (consent.optedOutAt && consent.optedOutAt >= consent.optedInAt)
      )
        return "unsubscribed";
      const inserted = await tx.sandboxWhatsAppSend.createMany({
        data: { eventKey, recipient, state: "sending" },
        skipDuplicates: true,
      });
      if (inserted.count) return "send";
      const retried = await tx.sandboxWhatsAppSend.updateMany({
        where: {
          eventKey,
          recipient,
          state: "retryable",
          attempts: { lt: 3 },
          updatedAt: { lte: new Date(Date.now() - 60000) },
        },
        data: { state: "sending", attempts: { increment: 1 } },
      });
      return retried.count ? "send" : "duplicate";
    });
    if (claim !== "send") {
      res.status(claim === "unsubscribed" ? 403 : 200).json({ status: claim });
      return;
    }
    let state = "unknown",
      providerId: string | null = null;
    try {
      const endpoint =
        "https://graph.facebook.com/" +
        process.env.META_GRAPH_VERSION +
        "/" +
        process.env.META_TEST_PHONE_ID +
        "/messages";
      const result = await fetch(endpoint, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          Authorization: "Bearer " + process.env.META_WHATSAPP_ACCESS_TOKEN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: recipient,
          type: "template",
          template: { name: "hello_world", language: { code: "en_US" } },
        }),
      });
      if (result.ok) {
        const body = await result.json();
        if (typeof body.messages?.[0]?.id === "string") {
          providerId = body.messages[0].id;
          state = "accepted";
        }
      } else if (result.status === 429) state = "retryable";
      else if (result.status >= 400 && result.status < 500) state = "failed";
    } catch {
      /* Ambiguous sends require reconciliation before another attempt. */
    }
    await prisma.sandboxWhatsAppSend.update({
      where: { eventKey },
      data: { state, providerId },
    });
    res.status(state === "accepted" ? 202 : 503).json({ status: state });
  },
);
