import { NextResponse } from "next/server";
import { createAccessToken, jsonError, verifyPassword } from "@/lib/server/auth";
import { dbQuery } from "@/lib/server/db";
import type { User } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { email?: string; password?: string };
    const email = (body.email || "").toLowerCase().trim();
    const password = body.password || "";

    const result = await dbQuery<User & { password_hash: string }>(
      `SELECT id, email, full_name, password_hash, created_at
       FROM users WHERE email = $1 LIMIT 1`,
      [email]
    );
    const userRow = result.rows[0];
    if (!userRow || !(await verifyPassword(password, userRow.password_hash))) {
      return jsonError("Incorrect email or password.", 401);
    }

    const access_token = await createAccessToken(userRow.id);
    return NextResponse.json({
      access_token,
      token_type: "bearer",
      user: {
        id: userRow.id,
        email: userRow.email,
        full_name: userRow.full_name,
        created_at: userRow.created_at,
      },
    });
  } catch (err) {
    console.error("Login error:", err);
    return jsonError(err instanceof Error ? err.message : "Login failed.", 500);
  }
}
