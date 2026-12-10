import crypto from "crypto";
import { NextResponse } from "next/server";
import { generateResetToken, jsonError } from "@/lib/server/auth";
import { dbQuery } from "@/lib/server/db";
import { sendEmailViaResend } from "@/lib/server/notifications";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { email?: string };
    const email = (body.email || "").toLowerCase().trim();
    const res = await dbQuery<{ id: string; email: string; full_name: string }>(
      `SELECT id, email, full_name FROM users WHERE email = $1 LIMIT 1`,
      [email]
    );
    const user = res.rows[0];
    if (user) {
      const { rawToken, tokenHash } = generateResetToken();
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      await dbQuery(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [crypto.randomUUID(), user.id, tokenHash, expiresAt]
      );
      const baseUrl = (process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/+$/, "");
      const resetUrl = `${baseUrl}/login?reset_token=${rawToken}`;
      await sendEmailViaResend(
        user.email,
        "JobPulse Password Reset",
        `<p>Hi ${user.full_name},</p><p><a href="${resetUrl}">Click here to reset your JobPulse password</a> (valid for 30 minutes).</p>`
      );
    }

    return NextResponse.json({
      message: "If an account exists for that email, a password reset link has been sent.",
    });
  } catch (err) {
    return jsonError(
      err instanceof Error ? err.message : "Failed to process password reset.",
      500
    );
  }
}
