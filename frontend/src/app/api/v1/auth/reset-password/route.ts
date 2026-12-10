import { NextResponse } from "next/server";
import { hashPassword, hashResetToken, jsonError } from "@/lib/server/auth";
import { dbQuery } from "@/lib/server/db";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { token?: string; new_password?: string };
    const token = (body.token || "").trim();
    const newPassword = body.new_password || "";

    if (!token || newPassword.length < 8) {
      return jsonError("Provide a valid token and password (min 8 chars).", 400);
    }

    const tokenHash = hashResetToken(token);
    const res = await dbQuery<{
      id: string;
      user_id: string;
      expires_at: string;
      used_at: string | null;
    }>(
      `SELECT id, user_id, expires_at, used_at
       FROM password_reset_tokens WHERE token_hash = $1 LIMIT 1`,
      [tokenHash]
    );
    const record = res.rows[0];
    if (!record || record.used_at || new Date(record.expires_at).getTime() < Date.now()) {
      return jsonError("Invalid or expired password reset token.", 400);
    }

    const passwordHash = await hashPassword(newPassword);
    await dbQuery(`UPDATE users SET password_hash = $1 WHERE id = $2`, [
      passwordHash,
      record.user_id,
    ]);
    await dbQuery(`UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`, [
      record.id,
    ]);

    return NextResponse.json({
      message: "Password updated successfully. You can now sign in.",
    });
  } catch (err) {
    return jsonError(
      err instanceof Error ? err.message : "Password reset failed.",
      500
    );
  }
}
