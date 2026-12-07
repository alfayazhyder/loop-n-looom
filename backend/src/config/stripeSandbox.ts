export function stripeSandboxEnabled() {
  return (
    (process.env.NODE_ENV !== "production" || process.env.APP_STAGE === "staging") &&
    process.env.STRIPE_SANDBOX_ENABLED === "true" &&
    Boolean(
      process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_") &&
        process.env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_") &&
        process.env.STRIPE_TEST_CUSTOMER_ID,
    )
  );
}
