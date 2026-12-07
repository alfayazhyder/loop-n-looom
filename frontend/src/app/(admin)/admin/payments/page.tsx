"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { authenticatedRequest } from "@/lib/session";
import { field, GateScreen, mainBtn, panel, useEngagementAdmin } from "@/components/admin/EngagementCommon";

type Gateway = { configured: boolean; enabled: boolean; accountId: string };
const path = "/api/admin/payment-gateway";

export default function PaymentsPage() {
  const { gate, gateError } = useEngagementAdmin();
  const [gateway, setGateway] = useState<Gateway>();
  const [accountId, setAccountId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (gate !== "ready") return;
    const controller = new AbortController();
    authenticatedRequest<Gateway>(path, { signal: controller.signal }).then(data => {
      setGateway(data);
      setAccountId(data.accountId);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Unable to load settings. Refresh to retry.");
    });
    return () => controller.abort();
  }, [gate]);

  async function save() {
    if (!gateway || busy) return;
    setBusy(true);
    setError("");
    try {
      const data = await authenticatedRequest<Gateway>(path, {
        method: "POST", body: JSON.stringify({ accountId: accountId.trim(), enabled: !gateway.enabled }),
      });
      setGateway(data);
      setAccountId(data.accountId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update checkout.");
    } finally {
      setBusy(false);
    }
  }

  if (gate !== "ready") return <GateScreen gate={gate} error={gateError} />;
  return <main className="mx-auto max-w-2xl px-5 py-14">
    <Link href="/admin" className="text-sm underline">← Dashboard</Link>
    <h1 className="my-7 font-serif text-4xl">Online payments</h1>
    <section className={panel}>
      <h2 className="font-serif text-2xl">Stripe Checkout · Test mode</h2>
      <p className="my-4 text-sm leading-6">Only the designated test shopper can start a payment. Pausing checkout keeps existing sessions and refunds available.</p>
      {error && <p role="alert" className="mb-4 text-red-800">{error}</p>}
      {gateway ? <form onSubmit={event => { event.preventDefault(); void save(); }}>
        <p role="status" className="mb-5 font-semibold">{gateway.enabled ? "Test checkout active" : "Test checkout off"}</p>
        <label className="text-sm">Stripe account ID
          <input className={field} value={accountId} onChange={e => setAccountId(e.target.value)}
            placeholder="acct_…" required pattern="acct_[A-Za-z0-9]{4,64}" disabled={gateway.enabled || busy} />
        </label>
        <p className="my-4 text-sm">Enter only the account ID. Manage payout bank details securely in Stripe.</p>
        {!gateway.configured && <p className="mb-4 text-sm text-amber-900">Configure the test key, webhook secret and test shopper on the server to enable verification.</p>}
        <button className={mainBtn} disabled={busy || !gateway.configured}>{busy ? "Saving…" : gateway.enabled ? "Pause test checkout" : "Verify account and activate test checkout"}</button>
        <a className="mt-5 block text-sm underline" href="https://dashboard.stripe.com/test/settings" target="_blank" rel="noopener noreferrer">Open Stripe test settings ↗</a>
      </form> : !error && <p role="status">Loading settings…</p>}
    </section>
  </main>;
}
