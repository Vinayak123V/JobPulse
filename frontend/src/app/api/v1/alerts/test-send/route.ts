import { NextResponse } from "next/server";
import { AuthError, jsonError, requireAuthUser } from "@/lib/server/auth";
import { dbQuery } from "@/lib/server/db";
import {
  renderDigestEmailHtml,
  sendEmailViaResend,
  sendTelegramAlert,
  type DigestJobItem,
} from "@/lib/server/notifications";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const user = await requireAuthUser(request);
    const prefRes = await dbQuery<{
      email_enabled: boolean;
      telegram_chat_id: string | null;
    }>(
      `SELECT email_enabled, telegram_chat_id FROM alert_preferences WHERE user_id = $1 LIMIT 1`,
      [user.id]
    );
    const pref = prefRes.rows[0] || { email_enabled: true, telegram_chat_id: null };

    const topMatchRes = await dbQuery<{
      title: string;
      company: string;
      location: string;
      salary: string | null;
      source: string;
      match_score: number;
      matched_skills: string[];
      apply_url: string;
    }>(
      `SELECT j.title, j.company, j.location, j.salary, j.source,
              m.match_score, m.matched_skills, j.apply_url
       FROM user_job_matches m
       JOIN jobs j ON m.job_id = j.id
       WHERE m.user_id = $1
       ORDER BY m.match_score DESC
       LIMIT 1`,
      [user.id]
    );

    const sampleItems: DigestJobItem[] =
      topMatchRes.rows.length > 0
        ? topMatchRes.rows.map((r) => ({
            ...r,
            match_score: Math.round(r.match_score * 10) / 10,
            matched_skills: (r.matched_skills || []).slice(0, 5),
          }))
        : [
            {
              title: "Senior Full-Stack Engineer (Next.js + PostgreSQL)",
              company: "JobPulse Demo Corp",
              location: "Bengaluru / Remote",
              salary: "₹28L - ₹42L",
              source: "linkedin",
              match_score: 91.5,
              matched_skills: ["TypeScript", "Next.js", "PostgreSQL", "Gemini AI"],
              apply_url: "https://www.linkedin.com/jobs/",
            },
          ];

    let emailSent = false;
    let telegramSent = false;
    const details: string[] = [];

    if (pref.email_enabled) {
      const html = renderDigestEmailHtml(user.full_name, sampleItems);
      const res = await sendEmailViaResend(
        user.email,
        "JobPulse Test Alert: Sample Job Match",
        html
      );
      emailSent = res.ok;
      details.push(`Email: ${res.info}`);
    } else {
      details.push("Email: disabled in preferences");
    }

    if (pref.telegram_chat_id) {
      const res = await sendTelegramAlert(pref.telegram_chat_id, sampleItems);
      telegramSent = res.ok;
      details.push(`Telegram: ${res.info}`);
    }

    return NextResponse.json({
      email_sent: emailSent,
      telegram_sent: telegramSent,
      details: details.join(" | "),
    });
  } catch (err) {
    if (err instanceof AuthError) return jsonError(err.message, err.status);
    return jsonError(err instanceof Error ? err.message : "Test alert failed.", 500);
  }
}
