import assert from "node:assert/strict";
import test from "node:test";
import { readCheckoutPricing, readyStockDeliveryDate, previewVat } from "../src/config/checkoutPricing";

test("missing, zero and invalid commercial rates remain distinct", () => {
  assert.equal(readCheckoutPricing().giftWrapFils, undefined);
  assert.equal(readCheckoutPricing('{"giftWrapFils":0}').giftWrapFils, 0);
  for (const data of ['{}x', '{"giftWrapFils":-1}', '{"deliveryFils":{"INVALID":100}}']) {
    assert.throws(() => readCheckoutPricing(data));
  }
});

test("ready-stock estimates honor a synthetic Dubai cutoff, closed dates and destination coverage", () => {
  const calendar = readCheckoutPricing(JSON.stringify({ readyStockCalendar: {
    weekdays: [1, 2, 3, 4, 5], closedDates: ["2026-11-23"], cutoff: "13:00",
    transitDays: { DUBAI: 0, AJMAN: 1 },
  } })).readyStockCalendar;
  const before = new Date("2026-11-20T08:59:00Z");
  const cutoff = new Date("2026-11-20T09:00:00Z");
  assert.equal(readyStockDeliveryDate(calendar, "DUBAI", before)?.toISOString().slice(0, 10), "2026-11-20");
  assert.equal(readyStockDeliveryDate(calendar, "DUBAI", cutoff)?.toISOString().slice(0, 10), "2026-11-24");
  assert.equal(readyStockDeliveryDate(calendar, "AJMAN", before)?.toISOString().slice(0, 10), "2026-11-24");
  assert.equal(readyStockDeliveryDate(calendar, "SHARJAH", before), null);
});

test("VAT preview keeps unconfirmed, unregistered, and inclusive amounts distinct", () => {
  assert.equal(previewVat(undefined, 10500).mode, "pending");
  assert.deepEqual(previewVat({ mode: "not_registered" }, 10500), { mode: "not_registered", includedFils: null });
  const rule = { mode: "uniform_inclusive" as const, basisPoints: 500 };
  assert.equal(previewVat(rule, 10500).includedFils, 500);
  assert.equal(previewVat(rule, 1050).includedFils, 50);
  assert.equal(previewVat(rule, null).includedFils, null);
});
