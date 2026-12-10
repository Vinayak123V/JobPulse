import { NextResponse } from "next/server";
import { AuthError, jsonError, requireAuthUser } from "@/lib/server/auth";
import { dbQuery } from "@/lib/server/db";
import type { JobListing } from "@/lib/types";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const user = await requireAuthUser(request);
    const { searchParams } = new URL(request.url);

    const source = searchParams.get("source") || "";
    const minScore = Math.max(0, Math.min(100, Number(searchParams.get("min_score") || "0")));
    const days = Number(searchParams.get("days") || "0");
    const workMode = searchParams.get("work_mode") || "";
    const statusFilter = searchParams.get("status") || "";
    const q = (searchParams.get("q") || "").trim();
    const page = Math.max(1, Number(searchParams.get("page") || "1"));
    const pageSize = Math.max(1, Math.min(100, Number(searchParams.get("page_size") || "20")));

    const statsRes = await dbQuery<{
      total_matched_jobs: string;
      new_today: string;
      saved_jobs: string;
      applied_jobs: string;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE m.status <> 'dismissed') AS total_matched_jobs,
         COUNT(*) FILTER (WHERE m.status <> 'dismissed' AND j.posted_at >= NOW() - INTERVAL '24 hours') AS new_today,
         COUNT(*) FILTER (WHERE m.status = 'saved') AS saved_jobs,
         COUNT(*) FILTER (WHERE m.status = 'applied') AS applied_jobs
       FROM user_job_matches m
       JOIN jobs j ON m.job_id = j.id
       WHERE m.user_id = $1`,
      [user.id]
    );

    const prefRes = await dbQuery<{
      email_enabled: boolean;
      telegram_chat_id: string | null;
      frequency: string;
    }>(
      `SELECT email_enabled, telegram_chat_id, frequency
       FROM alert_preferences WHERE user_id = $1 LIMIT 1`,
      [user.id]
    );

    const pref = prefRes.rows[0];
    let alertStatus = "Paused";
    if (pref && (pref.email_enabled || pref.telegram_chat_id)) {
      const map: Record<string, string> = {
        instant: "Active (Instant)",
        daily_digest: "Active (Daily Digest)",
        weekly: "Active (Weekly)",
      };
      alertStatus = map[pref.frequency] || "Active";
    }

    const whereParts: string[] = ["m.user_id = $1", "m.match_score >= $2"];
    const params: unknown[] = [user.id, minScore];

    if (statusFilter) {
      params.push(statusFilter);
      whereParts.push(`m.status = $${params.length}`);
    } else {
      whereParts.push("m.status <> 'dismissed'");
    }

    if (source) {
      params.push(source);
      const idx = params.length;
      whereParts.push(`(j.source = $${idx} OR j.also_seen_on @> jsonb_build_array($${idx}::text))`);
    }

    if (workMode) {
      params.push(workMode);
      whereParts.push(`j.work_mode = $${params.length}`);
    }

    if (days > 0) {
      params.push(days);
      whereParts.push(`j.posted_at >= NOW() - ($${params.length} * INTERVAL '1 day')`);
    }

    if (q) {
      params.push(`%${q}%`);
      const idx = params.length;
      whereParts.push(
        `(j.title ILIKE $${idx} OR j.company ILIKE $${idx} OR j.location ILIKE $${idx} OR j.description ILIKE $${idx})`
      );
    }

    const whereSql = whereParts.join(" AND ");
    const countRes = await dbQuery<{ total: string }>(
      `SELECT COUNT(*) AS total
       FROM user_job_matches m
       JOIN jobs j ON m.job_id = j.id
       WHERE ${whereSql}`,
      params
    );
    const total = Number(countRes.rows[0]?.total || 0);

    const offset = (page - 1) * pageSize;
    params.push(pageSize, offset);
    const limitIdx = params.length - 1;
    const offsetIdx = params.length;

    const itemsRes = await dbQuery<JobListing>(
      `SELECT
         j.id,
         m.id AS match_id,
         j.source,
         j.external_id,
         j.content_hash,
         j.title,
         j.company,
         j.location,
         j.job_type,
         j.work_mode,
         j.description,
         j.apply_url,
         j.salary,
         j.also_seen_on,
         j.posted_at,
         m.match_score,
         m.semantic_score,
         m.skill_score,
         m.matched_skills,
         m.missing_skills,
         m.status,
         m.notified_at
       FROM user_job_matches m
       JOIN jobs j ON m.job_id = j.id
       WHERE ${whereSql}
       ORDER BY m.match_score DESC, j.posted_at DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      params
    );

    const s = statsRes.rows[0];
    return NextResponse.json({
      stats: {
        total_matched_jobs: Number(s?.total_matched_jobs || 0),
        new_today: Number(s?.new_today || 0),
        saved_jobs: Number(s?.saved_jobs || 0),
        applied_jobs: Number(s?.applied_jobs || 0),
        platforms_monitored: [
          "linkedin",
          "indeed",
          "naukri",
          "remotive",
          "arbeitnow",
          "himalayas",
          "jobicy",
        ],
        alert_status: alertStatus,
      },
      items: itemsRes.rows,
      total,
      page,
      page_size: pageSize,
    });
  } catch (err) {
    if (err instanceof AuthError) return jsonError(err.message, err.status);
    console.error("List jobs error:", err);
    return jsonError(err instanceof Error ? err.message : "Failed to load jobs.", 500);
  }
}
