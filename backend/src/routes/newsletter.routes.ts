import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, type AuthenticatedRequest } from "../middleware/auth.middleware";

export const newsletter = Router();
newsletter.use(requireAuth, (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });

newsletter.get("/", async (req: AuthenticatedRequest, res) => {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id }, select: { email: true, emailVerifiedAt: true } });
  if (!user.emailVerifiedAt) { res.status(403).json({ message: "Verify your email address to manage subscriptions." }); return; }
  const subscriber = await prisma.newsletterSubscriber.findUnique({ where: { email: user.email }, select: { isActive: true } });
  res.json({ email: user.email, subscribed: subscriber?.isActive ?? false });
});

newsletter.put("/", async (req: AuthenticatedRequest, res) => {
  const input = z.object({ subscribed: z.boolean() }).strict().safeParse(req.body);
  if (!input.success) { res.status(400).json({ message: "Choose a newsletter preference." }); return; }
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id }, select: { email: true, emailVerifiedAt: true, preferredLocale: true } });
  if (!user.emailVerifiedAt) { res.status(403).json({ message: "Verify your email address to manage subscriptions." }); return; }
  const now = new Date();
  if (input.data.subscribed) {
    await prisma.$executeRaw`
      INSERT INTO newsletter_subscribers
        (id, "userId", email, "preferredLocale", "isActive", "consentAt", "createdAt", "updatedAt")
      VALUES (${randomUUID()}, ${req.user!.id}, ${user.email}, ${user.preferredLocale}, true, ${now}, ${now}, ${now})
      ON CONFLICT (email) DO UPDATE SET
        "isActive" = true, "consentAt" = EXCLUDED."consentAt", "unsubscribedAt" = NULL, "updatedAt" = EXCLUDED."updatedAt"
      WHERE newsletter_subscribers."isActive" = false
    `;
  } else {
    await prisma.newsletterSubscriber.updateMany({
      where: { email: user.email, isActive: true }, data: { isActive: false, unsubscribedAt: now },
    });
  }
  res.json({ email: user.email, subscribed: input.data.subscribed });
});
