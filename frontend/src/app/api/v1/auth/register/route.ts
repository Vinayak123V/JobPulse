import crypto from "crypto";
import { NextResponse } from "next/server";
import { createAccessToken, hashPassword, jsonError } from "@/lib/server/auth";
import { dbQuery } from "@/lib/server/db";
import type { User } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      email?: string;
      password?: string;
      full_name?: string;
    };
    const email = (body.email || "").toLowerCase().trim();
    const password = body.password || "";
    const fullName = (body.full_name || "").trim();

    if (!email || !email.includes("@")) {
      return jsonError("Please enter a valid email address.", 400);
    }
    if (password.length < 8) {
      return jsonError("Password must be at least 8 characters.", 400);
    }
    if (fullName.length < 2) {
      return jsonError("Full name must be at least 2 characters.", 400);
    }

    const existing = await dbQuery<{ id: string }>(
      `SELECT id FROM users WHERE email = $1 LIMIT 1`,
      [email]
    );
    if (existing.rows.length > 0) {
      return jsonError("An account with this email already exists.", 409);
    }

    const userId = crypto.randomUUID();
    const passwordHash = await hashPassword(password);

    const inserted = await dbQuery<User>(
      `INSERT INTO users (id, email, password_hash, full_name)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, full_name, created_at`,
      [userId, email, passwordHash, fullName]
    );

    await dbQuery(
      `INSERT INTO alert_preferences (
         user_id, email_enabled, frequency, min_match_score, preferred_locations, work_mode
       ) VALUES ($1, TRUE, 'daily_digest', 70, '[]'::jsonb, 'any')
       ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );

    const access_token = await createAccessToken(userId);
    return NextResponse.json(
      {
        access_token,
        token_type: "bearer",
        user: inserted.rows[0],
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("Register error:", err);
    return jsonError(
      err instanceof Error ? err.message : "Registration failed.",
      500
    );
  }
}
