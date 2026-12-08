import { randomUUID } from "node:crypto";

import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import type { LoginInput, RegisterInput } from "../validators/auth";
import { sendEmailVerificationOtp } from "./email.service";
import { createEmailVerificationCode } from "./emailVerification.service";
import { hashPassword, verifyPassword } from "../utils/password";
import { hashToken } from "../utils/tokenHash";
import {
  createAccessToken,
  createRefreshToken,
  type AuthUserRole,
} from "../utils/tokens";

const REFRESH_TOKEN_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export class AuthServiceError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = "AuthServiceError";
  }
}

function toPublicUser(user: {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  role: string;
  emailVerifiedAt: Date | null;
}) {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    phone: user.phone,
    role: user.role,
    emailVerified: Boolean(user.emailVerifiedAt),
  };
}

async function createSession(
  userId: string,
  role: AuthUserRole,
  userAgent?: string,
  ipAddress?: string,
) {
  const sessionId = randomUUID();

  const accessToken = createAccessToken(userId, role);
  const refreshToken = createRefreshToken(userId, sessionId);

  await prisma.refreshSession.create({
    data: {
      id: sessionId,
      userId,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_LIFETIME_MS),
      userAgent,
      ipAddress,
    },
  });

  return {
    accessToken,
    refreshToken,
  };
}

export async function registerUser(input: RegisterInput) {
  // Synthetic identities are restricted to the isolated Render preview.
  const preview = process.env.APP_STAGE === "staging" &&
    process.env.PREVIEW_SIGNUP === "true" && env.EMAIL_MODE === "console";
  if (preview && (!/^[a-z0-9_]{3,32}@preview\.invalid$/.test(input.email) || input.phone)) {
    throw new AuthServiceError("Use a test username with 3–32 letters, numbers or underscores. Leave out real contact details.", 400);
  }
  if (!preview && env.NODE_ENV === "production" && env.EMAIL_MODE !== "smtp") {
    throw new AuthServiceError("Email verification is temporarily unavailable. Please try again later.", 503);
  }
  const existingUser = await prisma.user.findUnique({
    where: {
      email: input.email,
    },
  });

  if (existingUser) {
    throw new AuthServiceError(
      preview ? "That test username is taken. Sign in or choose another." : "An account with this email already exists.",
      409,
    );
  }

  if (input.phone) {
    const existingPhone = await prisma.user.findUnique({
      where: {
        phone: input.phone,
      },
    });

    if (existingPhone) {
      throw new AuthServiceError(
        "An account with this phone number already exists.",
        409,
      );
    }
  }

  const passwordHash = await hashPassword(input.password);

  const user = await prisma.user.create({
    data: {
      email: input.email,
      passwordHash,
      firstName: input.firstName,
      lastName: input.lastName,
      phone: input.phone,
      role: "CUSTOMER",
      ...(preview ? { emailVerifiedAt: new Date() } : {}),
    },
  });

  if (preview) {
    return { user: toPublicUser(user), verificationRequired: false, message: "Test account created." };
  }

  const verificationCode = await createEmailVerificationCode(
    user.id,
    user.email,
  );

  await sendEmailVerificationOtp(
    user.email,
    verificationCode,
  );

  return {
    user: toPublicUser(user),
    verificationRequired: true,
    message:
      "Account created. Please verify your email using the verification code.",
  };
}

export async function loginUser(
  input: LoginInput,
  adminPortal: boolean,
  userAgent?: string,
  ipAddress?: string,
) {
  const user = await prisma.user.findUnique({
    where: {
      email: input.email,
    },
  });

  if (!user?.passwordHash) {
    throw new AuthServiceError("Invalid email or password.", 401);
  }

  if (user.status !== "ACTIVE") {
    throw new AuthServiceError(
      "This account is currently unavailable.",
      403,
    );
  }

  const passwordMatches = await verifyPassword(
    input.password,
    user.passwordHash,
  );

  if (!passwordMatches || adminPortal !== (user.role === "ADMIN" || user.role === "SUPER_ADMIN")) {
    throw new AuthServiceError("Invalid email or password.", 401);
  }

  if (!user.emailVerifiedAt) {
    throw new AuthServiceError(
      "Please verify your email before signing in.",
      403,
    );
  }

  const tokens = await createSession(
    user.id,
    user.role as AuthUserRole,
    userAgent,
    ipAddress,
  );

  await prisma.user.update({
    where: {
      id: user.id,
    },
    data: {
      lastLoginAt: new Date(),
    },
  });

  return {
    user: toPublicUser(user),
    ...tokens,
  };
}