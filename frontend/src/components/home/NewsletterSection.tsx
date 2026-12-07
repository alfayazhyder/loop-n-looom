"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { authenticatedRequest } from "@/lib/session";
import { ApiError } from "@/lib/api";

type Preference = { email: string; subscribed: boolean };

export default function NewsletterSection() {
  const [preference, setPreference] = useState<Preference | null>(null);
  const [guest, setGuest] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    authenticatedRequest<Preference>("/api/customer/newsletter", { signal: abort.signal })
      .then(result => { if (!abort.signal.aborted) setPreference(result); })
      .catch(error => {
        if (abort.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) setGuest(true);
        else setMessage(error instanceof Error ? error.message : "Newsletter preferences are unavailable.");
      });
    return () => abort.abort();
  }, []);
  async function update() {
    if (!preference || busy) return;
    setBusy(true);
    try {
      const result = await authenticatedRequest<Preference>("/api/customer/newsletter", {
        method: "PUT", body: JSON.stringify({ subscribed: !preference.subscribed }),
      });
      setPreference(result);
      setMessage(result.subscribed ? "You’re subscribed." : "You’re unsubscribed.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save your preference."); }
    finally { setBusy(false); }
  }
  const button = "inline-block rounded-full bg-brand-cocoa px-7 py-3 font-medium text-white disabled:opacity-50";
  return <section className="page-container py-16">
    <div className="rounded-[2.5rem] bg-brand-blush px-6 py-12 text-center">
      <h2 className="font-serif text-3xl">Studio newsletter</h2>
      <p className="mx-auto my-5 max-w-xl text-sm">Receive email about new crochet collections and gifting offers. You can unsubscribe here at any time.</p>
      {guest && <Link className={button} href="/login">Sign in to manage newsletter</Link>}
      {preference && <><p className="mb-4 text-sm">{preference.email}</p><button className={button} type="button" disabled={busy} onClick={() => void update()}>
        {busy ? "Saving…" : preference.subscribed ? "Unsubscribe" : "Subscribe to emails"}</button></>}
      <p role="status" className="mt-4 text-sm">{message}</p>
    </div>
  </section>;
}
