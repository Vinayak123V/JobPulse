import crypto from "crypto";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { NextResponse } from "next/server";
import { dbQuery } from "./db";
import type { User } from "@/lib/types";

function getJwtSecret(): Uint8Array {
  const secret =
    process.env.JWT_SECRET_KEY ||
    "jobpulse-dev-secret-change-in-production-env";
  return new TextEncoder().encode(secret);
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(
  plainPassword: string,
  passwordHash: string
): Promise<boolean> {
  return bcrypt.compare(plainPassword, passwordHash);
}

export async function createAccessToken(userId: string): Promise<string> {
  const mins = Number(process.env.ACCESS_TOKEN_EXPIRE_MINUTES || "1440");
  return new SignJWT({ type: "access" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${mins}m`)
    .sign(getJwtSecret());
}

export async function decodeAccessToken(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret(), {
      algorithms: ["HS256"],
    });
    if (payload.type !== "access" || !payload.sub) {
      return null;
    }
    return payload.sub;
  } catch {
    return null;
  }
}

export function generateResetToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  return { rawToken, tokenHash };
}

export function hashResetToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

export async function requireAuthUser(request: Request): Promise<User> {
  const authHeader = request.headers.get("authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    throw new AuthError("Missing authentication token", 401);
  }

  const userId = await decodeAccessToken(match[1]);
  if (!userId) {
    throw new AuthError("Invalid or expired authentication token", 401);
  }

  const result = await dbQuery<User>(
    `SELECT id, email, full_name, created_at FROM users WHERE id = $1 LIMIT 1`,
    [userId]
  );
  if (result.rows.length === 0) {
    throw new AuthError("User account no longer exists", 401);
  }
  return result.rows[0];
}

export function jsonError(message: string, status = 400): NextResponse {
  return NextResponse.json({ detail: message }, { status });
}
