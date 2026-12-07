import type { Metadata } from "next";
import { Inter, Playfair_Display } from "next/font/google";
import RegisterStoreWorker from "@/components/layout/RegisterStoreWorker";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const playfairDisplay = Playfair_Display({
  subsets: ["latin"],
  variable: "--font-serif",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "LOOP_N_LOOOM",
    template: "%s | LOOP_N_LOOOM",
  },
  description:
    "Premium handmade crochet creations, customised gifts, bouquets and thoughtful gifting across the UAE.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${inter.variable} ${playfairDisplay.variable}`}>
        {children}
        <RegisterStoreWorker />
      </body>
    </html>
  );
}