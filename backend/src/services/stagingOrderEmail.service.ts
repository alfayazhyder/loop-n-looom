import { z } from "zod";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import { deliverSmtpEmail } from "./email.service";

export async function deliverStagingOrderEmails() {
  const recipient = z.email().safeParse(process.env.EMAIL_TEST_RECIPIENT);
  const owner = z.uuid().safeParse(process.env.EMAIL_TEST_CUSTOMER_ID);
  if (env.NODE_ENV === "production" || env.EMAIL_MODE !== "smtp" ||
      process.env.EMAIL_SANDBOX_ENABLED !== "true" || !recipient.success || !owner.success) {
    throw new Error("Configure the staging SMTP sender and designated test customer first.");
  }

  const now = new Date();
  const eligible = {
    channel: "EMAIL" as const, status: "QUEUED" as const, recipient: recipient.data,
    userId: owner.data, order: { userId: owner.data, customerEmail: recipient.data },
    templateKey: { startsWith: "ORDER_STATUS_" }, emailClaimedAt: null,
    emailAttempts: { lt: 3 }, OR: [{ emailRetryAt: null }, { emailRetryAt: { lte: now } }],
  };
  const rows = await prisma.notification.findMany({
    where: eligible, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 25,
    select: { id: true, subject: true, body: true, emailAttempts: true },
  });
  const counts = { accepted: 0, retry: 0, failed: 0 };
  for (const row of rows) {
    if (!row.subject || !row.body) {
      const invalid = await prisma.notification.updateMany({
        where: { ...eligible, id: row.id }, data: { status: "FAILED", errorMessage: "Missing email content." },
      });
      counts.failed += invalid.count;
      continue;
    }
    const claim = await prisma.notification.updateMany({
      where: { ...eligible, id: row.id, emailAttempts: row.emailAttempts },
      data: { emailClaimedAt: now, emailAttempts: { increment: 1 }, emailRetryAt: null },
    });
    if (!claim.count) continue;
    let messageId: string;
    try {
      messageId = await deliverSmtpEmail({ to: recipient.data, subject: row.subject, text: row.body });
    } catch (error) {
      const code = error instanceof Error && "responseCode" in error ? Number(error.responseCode) : 0;
      const retry = code >= 400 && code < 500 && row.emailAttempts < 2;
      await prisma.notification.update({
        where: { id: row.id }, data: {
          status: retry ? "QUEUED" : "FAILED", emailClaimedAt: null,
          emailRetryAt: retry ? new Date(Date.now() + 60000 * (row.emailAttempts + 1)) : null,
          errorMessage: code ? `SMTP rejection ${code}` : "SMTP outcome unknown. Reconcile before resending.",
        },
      });
      counts[retry ? "retry" : "failed"]++;
      continue;
    }
    // A crash after SMTP acceptance leaves the row claimed for manual reconciliation.
    await prisma.notification.update({
      where: { id: row.id },
      data: { status: "SENT", sentAt: new Date(), providerMessageId: messageId, emailClaimedAt: null, errorMessage: null },
    });
    counts.accepted++;
  }
  return counts;
}
