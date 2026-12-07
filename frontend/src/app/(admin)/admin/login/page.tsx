import AuthFlow from "@/components/auth/AuthFlow";

export const metadata = { title: "Administrator sign in", robots: { index: false, follow: false } };

export default function AdminLogin() {
  return <AuthFlow mode="login" admin />;
}
