import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import ProductDetail from "@/components/shop/ProductDetail";
import { normalizeProduct } from "@/lib/catalog";

type Props = { params: Promise<{ slug: string }> };

const loadProduct = cache(async (slug: string) => {
  const base = new URL(process.env.BACKEND_INTERNAL_URL || "http://localhost:5000");
  const url = new URL(`/api/products/${encodeURIComponent(slug)}`, base.origin);
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (response.status === 404) notFound();
  if (!response.ok) throw new Error("The product catalogue is unavailable.");
  const product = normalizeProduct(await response.json());
  if (!product) throw new Error("The product catalogue returned an incomplete record.");
  return product;
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = await loadProduct((await params).slug);
  return {
    title: product.name,
    description: product.description || undefined,
    openGraph: { title: product.name, description: product.description || undefined,
      images: product.media.filter(image => image.url.startsWith("https://")).slice(0, 1).map(image => ({ url: image.url, alt: image.alt })) },
  };
}

export default async function ProductPage({ params }: Props) {
  const product = await loadProduct((await params).slug);
  return <ProductDetail key={product.id} product={product} />;
}
