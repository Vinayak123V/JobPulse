from datetime import datetime, timezone
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
import html
import logging
import smtplib
from typing import List, Sequence, Tuple
import uuid

import httpx
from jinja2 import Template
import resend
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.models import Job, NotificationLog, User, UserJobMatch

logger = logging.getLogger(__name__)

DIGEST_EMAIL_TEMPLATE = Template(
    """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>JobPulse Top Matches</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f6f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
          <tr>
            <td style="background:linear-gradient(135deg,#2563eb,#4f46e5);padding:28px 24px;color:#ffffff;">
              <h1 style="margin:0;font-size:22px;font-weight:700;">JobPulse AI Job Alerts</h1>
              <p style="margin:6px 0 0;font-size:14px;opacity:0.9;">
                Hi {{ user_name }}, we found {{ matches|length }} new high-match role(s) for your resume.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 24px;">
              {% for item in matches %}
              <div style="border:1px solid #e5e7eb;border-radius:10px;padding:16px;margin-bottom:14px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                  <tr>
                    <td>
                      <span style="display:inline-block;background:#eff6ff;color:#1d4ed8;font-size:11px;font-weight:600;padding:3px 8px;border-radius:999px;text-transform:uppercase;">
                        {{ item.source }}
                      </span>
                      <span style="display:inline-block;background:#ecfdf5;color:#047857;font-size:11px;font-weight:700;padding:3px 8px;border-radius:999px;margin-left:6px;">
                        {{ item.match_score }}% Match
                      </span>
                    </td>
                  </tr>
                </table>
                <h2 style="margin:10px 0 4px;font-size:17px;color:#111827;">{{ item.title }}</h2>
                <p style="margin:0 0 10px;font-size:14px;color:#4b5563;">
                  {{ item.company }} &bull; {{ item.location }}{% if item.salary %} &bull; {{ item.salary }}{% endif %}
                </p>
                {% if item.matched_skills %}
                <p style="margin:0 0 12px;font-size:12px;color:#065f46;">
                  <strong>Matched Skills:</strong> {{ item.matched_skills|join(', ') }}
                </p>
                {% endif %}
                <a href="{{ item.apply_url }}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:9px 16px;border-radius:8px;">
                  Apply Now &rarr;
                </a>
              </div>
              {% endfor %}
              <p style="margin:18px 0 0;font-size:12px;color:#6b7280;text-align:center;">
                Manage your alert frequency and match threshold on your
                <a href="{{ dashboard_url }}/settings" style="color:#2563eb;">JobPulse Settings</a>.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""
)


def render_digest_email_html(user_name: str, match_items: Sequence[dict]) -> str:
    """Render responsive HTML alert email for a batch of job matches."""
    return DIGEST_EMAIL_TEMPLATE.render(
        user_name=user_name,
        matches=match_items,
        dashboard_url=settings.FRONTEND_URL.rstrip("/"),
    )


def send_email_message(to_email: str, subject: str, html_body: str) -> Tuple[bool, str]:
    """Send an HTML email using Resend (primary) or SMTP (fallback)."""
    if settings.RESEND_API_KEY:
        try:
            resend.api_key = settings.RESEND_API_KEY
            resend.Emails.send(
                {
                    "from": settings.EMAIL_FROM,
                    "to": [to_email],
                    "subject": subject,
                    "html": html_body,
                }
            )
            return True, "Sent via Resend"
        except Exception as exc:
            logger.error("Resend email delivery failed for %s: %s", to_email, exc)
            if not settings.SMTP_HOST:
                return False, str(exc)

    if settings.SMTP_HOST:
        try:
            msg = MIMEMultipart("alternative")
            msg["Subject"] = subject
            msg["From"] = settings.EMAIL_FROM
            msg["To"] = to_email
            msg.attach(MIMEText(html_body, "html"))

            with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=15) as server:
                if settings.SMTP_USE_TLS:
                    server.starttls()
                if settings.SMTP_USER and settings.SMTP_PASSWORD:
                    server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
                server.sendmail(settings.EMAIL_FROM, [to_email], msg.as_string())
            return True, "Sent via SMTP"
        except Exception as exc:
            logger.error("SMTP email delivery failed for %s: %s", to_email, exc)
            return False, str(exc)

    logger.info("No email provider configured (RESEND_API_KEY/SMTP_HOST). Skipping send to %s.", to_email)
    return False, "No email provider configured (set RESEND_API_KEY or SMTP_HOST)"


def send_telegram_message(chat_id: str, text_html: str) -> Tuple[bool, str]:
    """Send an instant alert message via Telegram Bot API."""
    if not settings.TELEGRAM_BOT_TOKEN:
        return False, "TELEGRAM_BOT_TOKEN not configured"
    if not chat_id:
        return False, "Missing Telegram chat_id"

    url = f"https://api.telegram.org/bot{settings.TELEGRAM_BOT_TOKEN}/sendMessage"
    payload = {
        "chat_id": chat_id,
        "text": text_html,
        "parse_mode": "HTML",
        "disable_web_page_preview": True,
    }
    try:
        with httpx.Client(timeout=15.0) as client:
            resp = client.post(url, json=payload)
            resp.raise_for_status()
        return True, "Sent via Telegram"
    except Exception as exc:
        logger.error("Telegram delivery failed for chat %s: %s", chat_id, exc)
        return False, str(exc)


def format_telegram_digest(match_items: Sequence[dict]) -> str:
    """Build concise HTML-formatted Telegram notification body."""
    lines = ["<b>JobPulse: New Matched Jobs</b>\n"]
    for item in match_items[:5]:
        title = html.escape(item["title"])
        company = html.escape(item["company"])
        loc = html.escape(item["location"])
        source = html.escape(item["source"].upper())
        url = html.escape(item["apply_url"])
        lines.append(
            f"• <b>{title}</b> — {company} ({loc})\n"
            f"  Match: <b>{item['match_score']}%</b> | {source} | <a href=\"{url}\">Apply Now</a>"
        )
    return "\n".join(lines)


def send_password_reset_email(to_email: str, full_name: str, reset_token: str) -> Tuple[bool, str]:
    """Send password reset link email to user."""
    reset_url = f"{settings.FRONTEND_URL.rstrip('/')}/login?reset_token={reset_token}"
    html_body = (
        f"<p>Hi {html.escape(full_name)},</p>"
        f"<p>Click below to reset your JobPulse password (valid for {settings.PASSWORD_RESET_TOKEN_EXPIRE_MINUTES} minutes):</p>"
        f"<p><a href=\"{html.escape(reset_url)}\">Reset Password</a></p>"
        "<p>If you did not request this, you can safely ignore this email.</p>"
    )
    return send_email_message(to_email, "JobPulse Password Reset", html_body)


def dispatch_alerts_for_user_sync(
    db: Session,
    user: User,
    matches_with_jobs: Sequence[Tuple[UserJobMatch, Job]],
    email_enabled: bool,
    telegram_chat_id: str | None,
) -> int:
    """
    Filter out jobs already present in notification_logs, dispatch email/Telegram alerts,
    and atomically record notification_logs + notified_at.
    """
    if not matches_with_jobs:
        return 0

    job_ids = [job.id for _, job in matches_with_jobs]
    already_notified_ids = set(
        db.execute(
            select(NotificationLog.job_id).where(
                NotificationLog.user_id == user.id,
                NotificationLog.job_id.in_(job_ids),
                NotificationLog.status == "sent",
            )
        ).scalars().all()
    )

    pending = [(m, j) for m, j in matches_with_jobs if j.id not in already_notified_ids]
    if not pending:
        return 0

    payload_items: List[dict] = [
        {
            "job_id": job.id,
            "title": job.title,
            "company": job.company,
            "location": job.location,
            "salary": job.salary,
            "source": job.source,
            "match_score": round(match.match_score, 1),
            "matched_skills": (match.matched_skills or [])[:6],
            "apply_url": job.apply_url,
        }
        for match, job in pending[:10]
    ]

    channels_sent: List[Tuple[str, bool, str]] = []
    if email_enabled:
        html_body = render_digest_email_html(user.full_name, payload_items)
        ok, info = send_email_message(
            user.email,
            f"JobPulse: {len(payload_items)} New Job Match(es) Found",
            html_body,
        )
        channels_sent.append(("email", ok, info))

    if telegram_chat_id:
        tg_body = format_telegram_digest(payload_items)
        ok, info = send_telegram_message(telegram_chat_id, tg_body)
        channels_sent.append(("telegram", ok, info))

    now = datetime.now(timezone.utc)
    notified_jobs = 0
    for channel, ok, info in channels_sent:
        for match, job in pending[:10]:
            log_stmt = (
                pg_insert(NotificationLog)
                .values(
                    id=uuid.uuid4(),
                    user_id=user.id,
                    job_id=job.id,
                    channel=channel,
                    status="sent" if ok else "failed",
                    error_message=None if ok else info,
                    sent_at=now,
                )
                .on_conflict_do_nothing(constraint="uq_notification_user_job_channel")
            )
            db.execute(log_stmt)
            if ok and match.notified_at is None:
                match.notified_at = now
                notified_jobs += 1

    db.commit()
    return notified_jobs
