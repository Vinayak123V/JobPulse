import { NextResponse } from "next/server";
import { AuthError, jsonError, requireAuthUser } from "@/lib/server/auth";
import { dbQuery } from "@/lib/server/db";
import type { AlertPreferences } from "@/lib/types";

export const runtime = "nodejs";

async function getOrCreatePreferences(userId: string): Promise<AlertPreferences> {
  const res = await dbQuery<AlertPreferences>(
    `SELECT user_id, email_enabled, telegram_chat_id, frequency, min_match_score,
            preferred_locations, expected_salary_min, expected_salary_max,
            work_mode, updated_at
     FROM alert_preferences WHERE user_id = $1 LIMIT 1`,
    [userId]
  );
  if (res.rows.length > 0) return res.rows[0];

  const inserted = await dbQuery<AlertPreferences>(
    `INSERT INTO alert_preferences (
       user_id, email_enabled, frequency, min_match_score, preferred_locations, work_mode
     ) VALUES ($1, TRUE, 'daily_digest', 70, '[]'::jsonb, 'any')
     RETURNING user_id, email_enabled, telegram_chat_id, frequency, min_match_score,
               preferred_locations, expected_salary_min, expected_salary_max,
               work_mode, updated_at`,
    [userId]
  );
  return inserted.rows[0];
}

export async function GET(request: Request) {
  try {
    const user = await requireAuthUser(request);
    const prefs = await getOrCreatePreferences(user.id);
    return NextResponse.json(prefs);
  } catch (err) {
    if (err instanceof AuthError) return jsonError(err.message, err.status);
    return jsonError(err instanceof Error ? err.message : "Failed to load preferences.", 500);
  }
}

export async function PUT(request: Request) {
  try {
    const user = await requireAuthUser(request);
    await getOrCreatePreferences(user.id);
    const body = (await request.json()) as Partial<AlertPreferences>;

    if (
      body.expected_salary_min != null &&
      body.expected_salary_max != null &&
      body.expected_salary_min > body.expected_salary_max
    ) {
      return jsonError(
        "Minimum expected salary cannot exceed maximum expected salary.",
        400
      );
    }

    const locations = (body.preferred_locations || [])
      .map((l) => l.trim())
      .filter(Boolean);

    const updated = await dbQuery<AlertPreferences>(
      `UPDATE alert_preferences
       SET email_enabled = $1,
           telegram_chat_id = $2,
           frequency = $3,
           min_match_score = $4,
           preferred_locations = $5::jsonb,
           expected_salary_min = $6,
           expected_salary_max = $7,
           work_mode = $8,
           updated_at = NOW()
       WHERE user_id = $9
       RETURNING user_id, email_enabled, telegram_chat_id, frequency, min_match_score,
                 preferred_locations, expected_salary_min, expected_salary_max,
                 work_mode, updated_at`,
      [
        body.email_enabled ?? true,
        body.telegram_chat_id?.trim() || null,
        body.frequency || "daily_digest",
        Math.max(0, Math.min(100, Number(body.min_match_score ?? 70))),
        JSON.stringify(locations),
        body.expected_salary_min ?? null,
        body.expected_salary_max ?? null,
        body.work_mode || "any",
        user.id,
      ]
    );

    return NextResponse.json(updated.rows[0]);
  } catch (err) {
    if (err instanceof AuthError) return jsonError(err.message, err.status);
    return jsonError(err instanceof Error ? err.message : "Failed to update preferences.", 500);
  }
}
