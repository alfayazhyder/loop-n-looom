"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiRequest } from "@/lib/api";
type Review = { id: string; displayName: string | null; rating: number; content: string; product: { slug: string; nameEn: string } };

export default function CustomerLoveSection() {
  const [reviews, setReviews] = useState<Review[]>([]);
  useEffect(() => {
    const abort = new AbortController();
    apiRequest<{ reviews: Review[] }>("/api/products/reviews/featured", { signal: abort.signal })
      .then(result => { if (!abort.signal.aborted) setReviews(result.reviews); }).catch(() => {});
    return () => abort.abort();
  }, []);
  if (!reviews.length) return null;
  return <section className="bg-brand-cream py-16">
    <div className="page-container">
      <h2 className="mb-8 font-serif text-3xl">From verified buyers</h2>
      <div className="grid gap-6 lg:grid-cols-3">{reviews.map(review =>
        <article key={review.id} className="rounded-3xl border border-[#EADFD8] bg-white p-7">
          <p className="text-sm">{review.rating} out of 5</p>
          <blockquote className="my-4 whitespace-pre-wrap break-words">{review.content}</blockquote>
          <p className="text-sm">{review.displayName || "Verified buyer"}</p>
          <Link href={`/products/${encodeURIComponent(review.product.slug)}`} className="mt-3 block text-sm underline">{review.product.nameEn}</Link>
        </article>)}</div>
    </div>
  </section>;
}
