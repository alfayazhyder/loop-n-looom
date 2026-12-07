"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { authenticatedRequest } from "@/lib/session";
import { label } from "@/lib/checkout";

type Receipt = {
  reference: string; orderNumber: string; status: string; method: string; currency: string;
  amount: string; paidAt: string; refundedAt: string | null; testPayment: boolean;
};
const date = (value: string) => new Intl.DateTimeFormat("en-AE", {
  timeZone: "Asia/Dubai", dateStyle: "long", timeStyle: "short",
}).format(new Date(value));

export default function PaymentReceipt({ orderId, paymentId }: { orderId: string; paymentId: string }) {
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    authenticatedRequest<Receipt>(`/api/customer/orders/${encodeURIComponent(orderId)}/payments/${encodeURIComponent(paymentId)}/receipt`,
      { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setReceipt(data);
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load receipt.");
    });
    return () => controller.abort();
  }, [orderId, paymentId]);
  return <section className="payment-receipt mx-auto max-w-2xl px-6 py-12">
    <Link className="text-sm underline print:hidden" href={`/orders/${encodeURIComponent(orderId)}`}>Back to order</Link>
    <h1 className="mt-6 font-serif text-4xl">Payment receipt</h1>
    {error ? <p role="alert">{error}</p> : !receipt ? <p role="status">Loading receipt…</p> :
      <>
        <p className="mt-4 font-semibold">LOOP_N_LOOOM</p>
        {receipt.testPayment && <p className="my-3 font-bold">Test payment · No money collected</p>}
        <dl className="mt-7 grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 border-y py-5">
          <dt>Order</dt><dd>{receipt.orderNumber}</dd>
          <dt>Payment reference</dt><dd className="break-all">{receipt.reference}</dd>
          <dt>Payment method</dt><dd>{label(receipt.method)}</dd>
          <dt>Payment date</dt><dd>{date(receipt.paidAt)} UAE</dd>
          <dt>Original payment</dt><dd>{receipt.currency} {receipt.amount}</dd>
          <dt>Current status</dt><dd>{label(receipt.status)}</dd>
          {receipt.status === "REFUNDED" && <><dt>Full refund</dt><dd>{receipt.currency} {receipt.amount}</dd></>}
          {receipt.refundedAt && <><dt>Refund date</dt><dd>{date(receipt.refundedAt)} UAE</dd></>}
        </dl>
        <p className="mt-5 text-sm">This receipt documents the recorded payment.</p>
        <button type="button" onClick={() => window.print()} className="mt-6 rounded-full bg-brand-cocoa px-6 py-3 text-white print:hidden">Print or save PDF</button>
      </>}
  </section>;
}
