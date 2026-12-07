import PaymentReceipt from "@/components/orders/PaymentReceipt";

export const metadata = { title: "Payment receipt", robots: { index: false, follow: false } };

export default async function ReceiptPage({ params }: {
  params: Promise<{ orderId: string; paymentId: string }>;
}) {
  const { orderId, paymentId } = await params;
  return <PaymentReceipt key={orderId + paymentId} orderId={orderId} paymentId={paymentId} />;
}
