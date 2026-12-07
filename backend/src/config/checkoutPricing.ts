import { z } from "zod";

const fils = z.number().int().nonnegative().max(999999999);
const emirate = z.enum(["ABU_DHABI", "DUBAI", "SHARJAH", "AJMAN", "UMM_AL_QUWAIN", "RAS_AL_KHAIMAH", "FUJAIRAH"]);
const policy = z.object({
  deliveryFils: z.partialRecord(emirate, fils).optional(),
  giftWrapFils: fils.optional(),
  vatPreview: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("not_registered") }).strict(),
    z.object({ mode: z.literal("uniform_inclusive"), basisPoints: z.number().int().positive().max(10000) }).strict(),
  ]).optional(),
  readyStockCalendar: z.object({
    weekdays: z.array(z.number().int().min(0).max(6)).nonempty(),
    closedDates: z.array(z.iso.date()),
    cutoff: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
    transitDays: z.partialRecord(emirate, z.number().int().min(0).max(365)),
  }).strict().optional(),
}).strict();

export function readCheckoutPricing(json?: string) {
  if (json === undefined) return policy.parse({});
  try {
    return policy.parse(JSON.parse(json));
  } catch {
    throw new Error("Invalid CHECKOUT_PRICING_JSON. Check the emirates, integer fils, and calendar settings.");
  }
}

// Zero transit days means same-day service for an eligible ready-stock cart.
// An order at the cutoff starts on the next operating date. Calendar dates use Dubai time.
export function readyStockDeliveryDate(
  calendar: z.infer<typeof policy>["readyStockCalendar"],
  destination: z.infer<typeof emirate>,
  now = new Date(),
): Date | null {
  const days = calendar?.transitDays[destination];
  if (!calendar || days === undefined) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dubai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const local = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const date = new Date(local.year + "-" + local.month + "-" + local.day + "T00:00:00Z");
  if (local.hour + ":" + local.minute >= calendar.cutoff) date.setUTCDate(date.getUTCDate() + 1);
  const closed = new Set(calendar.closedDates);
  let remaining = days;
  while (true) {
    const open = calendar.weekdays.includes(date.getUTCDay()) && !closed.has(date.toISOString().slice(0, 10));
    if (open) {
      if (remaining === 0) return date;
      remaining--;
    }
    date.setUTCDate(date.getUTCDate() + 1);
  }
}

// Preview only. Uniform inclusive mode requires the same accountant-approved
// treatment for every item, shipping and wrapping. Store credit is tender.
export function previewVat(rule: z.infer<typeof policy>["vatPreview"], grossFils: number | null) {
  if (!rule) return { mode: "pending" as const, includedFils: null };
  if (rule.mode === "not_registered") return { mode: rule.mode, includedFils: null };
  if (grossFils === null) return { mode: rule.mode, includedFils: null };
  const denominator = 10000n + BigInt(rule.basisPoints);
  const numerator = BigInt(grossFils) * BigInt(rule.basisPoints);
  return { mode: rule.mode, includedFils: Number((2n * numerator + denominator) / (2n * denominator)) };
}
