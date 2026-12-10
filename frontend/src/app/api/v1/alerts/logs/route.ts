import { NextResponse } from "next/server";
import { AuthError, jsonError, requireAuthUser } from "@/lib/server/auth";
import { dbQuery } from "@/lib/server/db";
import type { NotificationLogItem } from "@/lib/types";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const user = await requireAuthUser(request);
    const res = await dbQuery<NotificationLogItem>(
      `SELECT id, job_id, channel, status, error_message, sent_at
       FROM notification_logs
       WHERE user_id = $1
       ORDER BY sent_at DESC
       LIMIT 50`,
      [user.id]
    );
    return NextResponse.json(res.rows);
  } catch (err) {
    if (err instanceof AuthError) return jsonError(err.message, err.status);
    return jsonError(err instanceof Error ? err.message : "Failed to load logs.", 500);
  }
}
