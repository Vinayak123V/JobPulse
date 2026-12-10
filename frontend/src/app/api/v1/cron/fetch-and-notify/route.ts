import crypto from "crypto";
import { NextResponse } from "next/server";
import { fetchAcrossPlatforms, persistDeduplicatedJobs } from "@/lib/server/connectors";
import { dbQuery } from "@/lib/server/db";
import { generateProfileEmbedding } from "@/lib/server/gemini";
import { scoreAndUpsertMatches } from "@/lib/server/matching";
import {
  renderDigestEmailHtml,
  sendEmailViaResend,
  sendTelegramAlert,
  type DigestJobItem,
} from "@/lib/server/notifications";
import type { ParsedResumeData } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (cronSecret) {
    const auth = request.headers.get("authorization") || "";
    if (auth !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ detail: "Unauthorized cron trigger" }, { status: 401 });
    }
  }

  try {
    const usersRes = await dbQuery<{
      user_id: string;
      email: string;
      full_name: string;
      parsed_data: ParsedResumeData;
      raw_text: string;
      email_enabled: boolean;
      telegram_chat_id: string | null;
      min_match_score: number;
      preferred_locations: string[];
      work_mode: string;
    }>(
      `SELECT u.id AS user_id, u.email, u.full_name,
              r.parsed_data, r.raw_text,
              COALESCE(p.email_enabled, TRUE) AS email_enabled,
              p.telegram_chat_id,
              COALESCE(p.min_match_score, 70) AS min_match_score,
              COALESCE(p.preferred_locations, '[]'::jsonb) AS preferred_locations,
              COALESCE(p.work_mode, 'any') AS work_mode
       FROM users u
       JOIN resumes r ON r.user_id = u.id
       LEFT JOIN alert_preferences p ON p.user_id = u.id`
    );

    if (usersRes.rows.length === 0) {
      return NextResponse.json({ status: "skipped", reason: "no_active_resumes" });
    }

    const roles = new Set<string>();
    const locs = new Set<string>();
    const skills = new Set<string>();
    for (const u of usersRes.rows) {
      for (const role of (u.parsed_data?.target_roles || []).slice(0, 2)) {
        if (role.trim()) roles.add(role.trim());
      }
      for (const sk of (u.parsed_data?.skills || []).slice(0, 3)) {
        if (sk.trim()) skills.add(sk.trim());
      }
      const userLocs = u.preferred_locations?.length
        ? u.preferred_locations
        : u.parsed_data?.preferred_locations || [];
      for (const loc of userLocs.slice(0, 2)) {
        if (loc.trim()) locs.add(loc.trim());
      }
    }

    const rawJobs = await fetchAcrossPlatforms([...roles], [...locs], 15, [...skills]);
    const batch = await persistDeduplicatedJobs(rawJobs);

    let alertsSent = 0;
    for (const u of usersRes.rows) {
      const emb = await generateProfileEmbedding(u.parsed_data, u.raw_text);
      await scoreAndUpsertMatches(u.user_id, u.parsed_data, emb);

      if (!u.email_enabled && !u.telegram_chat_id) continue;

      const pendingRes = await dbQuery<
        DigestJobItem & { job_id: string; match_id: string }
      >(
        `SELECT m.id AS match_id, j.id AS job_id, j.title, j.company, j.location,
                j.salary, j.source, m.match_score, m.matched_skills, j.apply_url
         FROM user_job_matches m
         JOIN jobs j ON m.job_id = j.id
         LEFT JOIN notification_logs nl
           ON nl.user_id = m.user_id AND nl.job_id = m.job_id AND nl.status = 'sent'
         WHERE m.user_id = $1
           AND m.notified_at IS NULL
           AND m.status <> 'dismissed'
           AND m.match_score >= $2
           AND ($3 = 'any' OR j.work_mode = $3)
           AND nl.id IS NULL
         ORDER BY m.match_score DESC
         LIMIT 10`,
        [u.user_id, u.min_match_score, u.work_mode]
      );

      if (pendingRes.rows.length === 0) continue;

      const items: DigestJobItem[] = pendingRes.rows.map((r) => ({
        title: r.title,
        company: r.company,
        location: r.location,
        salary: r.salary,
        source: r.source,
        match_score: Math.round(r.match_score * 10) / 10,
        matched_skills: (r.matched_skills || []).slice(0, 6),
        apply_url: r.apply_url,
      }));

      const results: Array<{ channel: string; ok: boolean; info: string }> = [];
      if (u.email_enabled) {
        const html = renderDigestEmailHtml(u.full_name, items);
        const r = await sendEmailViaResend(
          u.email,
          `JobPulse: ${items.length} New Job Match(es) Found`,
          html
        );
        results.push({ channel: "email", ...r });
      }
      if (u.telegram_chat_id) {
        const r = await sendTelegramAlert(u.telegram_chat_id, items);
        results.push({ channel: "telegram", ...r });
      }

      for (const ch of results) {
        for (const row of pendingRes.rows) {
          await dbQuery(
            `INSERT INTO notification_logs (id, user_id, job_id, channel, status, error_message)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT ON CONSTRAINT uq_notification_user_job_channel DO NOTHING`,
            [
              crypto.randomUUID(),
              u.user_id,
              row.job_id,
              ch.channel,
              ch.ok ? "sent" : "failed",
              ch.ok ? null : ch.info,
            ]
          );
          if (ch.ok) {
            await dbQuery(
              `UPDATE user_job_matches SET notified_at = NOW() WHERE id = $1 AND notified_at IS NULL`,
              [row.match_id]
            );
            alertsSent += 1;
          }
        }
      }
    }

    return NextResponse.json({
      ...batch,
      users_processed: usersRes.rows.length,
      alerts_sent: alertsSent,
    });
  } catch (err) {
    console.error("Cron error:", err);
    return NextResponse.json(
      { detail: err instanceof Error ? err.message : "Cron execution failed" },
      { status: 500 }
    );
  }
}
