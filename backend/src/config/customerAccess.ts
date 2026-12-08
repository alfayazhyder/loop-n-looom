// Only the dedicated staging launcher opts in. Never assert ownership of an inbox.
export const passwordOnlyPreview =
  process.env.APP_STAGE === "staging" && process.env.PREVIEW_SIGNUP === "true";

export function canStartSession(user: { role: string; emailVerifiedAt: Date | null }) {
  return user.emailVerifiedAt !== null || (passwordOnlyPreview && user.role === "CUSTOMER");
}
