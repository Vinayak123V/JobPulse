export interface DigestJobItem {
  title: string;
  company: string;
  location: string;
  salary?: string | null;
  source: string;
  match_score: number;
  matched_skills: string[];
  apply_url: string;
}

function escapeHtml(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderDigestEmailHtml(
  userName: string,
  matches: DigestJobItem[]
): string {
  const dashboardUrl = (process.env.FRONTEND_URL || "").replace(/\/+$/, "");
  const cards = matches
    .map(
      (item) => `
      <div style="border:1px solid #e5e7eb;border-radius:10px;padding:16px;margin-bottom:14px;">
        <div>
          <span style="display:inline-block;background:#eff6ff;color:#1d4ed8;font-size:11px;font-weight:600;padding:3px 8px;border-radius:999px;text-transform:uppercase;">
            ${escapeHtml(item.source)}
          </span>
          <span style="display:inline-block;background:#ecfdf5;color:#047857;font-size:11px;font-weight:700;padding:3px 8px;border-radius:999px;margin-left:6px;">
            ${item.match_score}% Match
          </span>
        </div>
        <h2 style="margin:10px 0 4px;font-size:17px;color:#111827;">${escapeHtml(item.title)}</h2>
        <p style="margin:0 0 10px;font-size:14px;color:#4b5563;">
          ${escapeHtml(item.company)} &bull; ${escapeHtml(item.location)}${
        item.salary ? ` &bull; ${escapeHtml(item.salary)}` : ""
      }
        </p>
        ${
          item.matched_skills.length > 0
            ? `<p style="margin:0 0 12px;font-size:12px;color:#065f46;"><strong>Matched Skills:</strong> ${escapeHtml(
                item.matched_skills.join(", ")
              )}</p>`
            : ""
        }
        <a href="${escapeHtml(
          item.apply_url
        )}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:9px 16px;border-radius:8px;">
          Apply Now &rarr;
        </a>
      </div>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>JobPulse Top Matches</title></head>
<body style="margin:0;padding:0;background-color:#f4f6f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
          <tr>
            <td style="background:linear-gradient(135deg,#2563eb,#4f46e5);padding:28px 24px;color:#ffffff;">
              <h1 style="margin:0;font-size:22px;font-weight:700;">JobPulse AI Job Alerts</h1>
              <p style="margin:6px 0 0;font-size:14px;opacity:0.9;">
                Hi ${escapeHtml(userName)}, we found ${matches.length} new high-match role(s) for your resume.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 24px;">
              ${cards}
              ${
                dashboardUrl
                  ? `<p style="margin:18px 0 0;font-size:12px;color:#6b7280;text-align:center;">Manage your alerts in <a href="${escapeHtml(
                      dashboardUrl
                    )}/settings" style="color:#2563eb;">JobPulse Settings</a>.</p>`
                  : ""
              }
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendEmailViaResend(
  toEmail: string,
  subject: string,
  html: string
): Promise<{ ok: boolean; info: string }> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, info: "No email provider configured (set RESEND_API_KEY)" };
  }

  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || "JobPulse Alerts <onboarding@resend.dev>",
        to: [toEmail],
        subject,
        html,
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      return { ok: false, info: `Resend HTTP ${resp.status}: ${errText}` };
    }
    return { ok: true, info: "Sent via Resend" };
  } catch (err) {
    return { ok: false, info: err instanceof Error ? err.message : "Email failed" };
  }
}

export async function sendTelegramAlert(
  chatId: string,
  matches: DigestJobItem[]
): Promise<{ ok: boolean; info: string }> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) {
    return { ok: false, info: "TELEGRAM_BOT_TOKEN not configured" };
  }
  if (!chatId) {
    return { ok: false, info: "Missing Telegram chat_id" };
  }

  const lines = ["<b>JobPulse: New Matched Jobs</b>\n"];
  for (const item of matches.slice(0, 5)) {
    lines.push(
      `• <b>${escapeHtml(item.title)}</b> — ${escapeHtml(item.company)} (${escapeHtml(
        item.location
      )})\n  Match: <b>${item.match_score}%</b> | ${escapeHtml(
        item.source.toUpperCase()
      )} | <a href="${escapeHtml(item.apply_url)}">Apply Now</a>`
    );
  }

  try {
    const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: lines.join("\n"),
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
    });
    if (!resp.ok) {
      return { ok: false, info: `Telegram HTTP ${resp.status}` };
    }
    return { ok: true, info: "Sent via Telegram" };
  } catch (err) {
    return { ok: false, info: err instanceof Error ? err.message : "Telegram failed" };
  }
}
