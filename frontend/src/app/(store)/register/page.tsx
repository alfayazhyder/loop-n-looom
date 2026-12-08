import type { Metadata } from "next";

import AuthFlow from "@/components/auth/AuthFlow";

export const metadata: Metadata = {
  title: "Create Account",
};

export const dynamic = "force-dynamic";

export default function Page() {
  return <AuthFlow preview={process.env.PREVIEW_SIGNUP === "true"} mode="register" />;
}