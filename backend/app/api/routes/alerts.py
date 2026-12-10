import asyncio
from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.models import AlertPreference, Job, NotificationLog, User, UserJobMatch
from app.db.session import get_db
from app.schemas.alert import (
    AlertPreferencesResponse,
    AlertPreferencesUpdate,
    NotificationLogResponse,
    TestAlertResponse,
)
from app.services.notifications import (
    format_telegram_digest,
    render_digest_email_html,
    send_email_message,
    send_telegram_message,
)

router = APIRouter(prefix="/alerts", tags=["Alerts"])


async def _get_or_create_preferences(db: AsyncSession, user: User) -> AlertPreference:
    pref = (
        await db.execute(select(AlertPreference).where(AlertPreference.user_id == user.id))
    ).scalar_one_or_none()
    if pref is None:
        pref = AlertPreference(
            user_id=user.id,
            email_enabled=True,
            frequency="daily_digest",
            min_match_score=70,
            preferred_locations=[],
            work_mode="any",
        )
        db.add(pref)
        await db.commit()
        await db.refresh(pref)
    return pref


@router.get("/preferences", response_model=AlertPreferencesResponse)
async def get_alert_preferences(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AlertPreferencesResponse:
    """Get current user's notification & search preferences."""
    pref = await _get_or_create_preferences(db, current_user)
    return AlertPreferencesResponse.model_validate(pref)


@router.put("/preferences", response_model=AlertPreferencesResponse)
async def update_alert_preferences(
    payload: AlertPreferencesUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AlertPreferencesResponse:
    """Update notification channels, frequency, match threshold, salary, and locations."""
    if (
        payload.expected_salary_min is not None
        and payload.expected_salary_max is not None
        and payload.expected_salary_min > payload.expected_salary_max
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Minimum expected salary cannot exceed maximum expected salary.",
        )

    pref = await _get_or_create_preferences(db, current_user)
    pref.email_enabled = payload.email_enabled
    pref.telegram_chat_id = payload.telegram_chat_id.strip() if payload.telegram_chat_id else None
    pref.frequency = payload.frequency
    pref.min_match_score = payload.min_match_score
    pref.preferred_locations = [loc.strip() for loc in payload.preferred_locations if loc.strip()]
    pref.expected_salary_min = payload.expected_salary_min
    pref.expected_salary_max = payload.expected_salary_max
    pref.work_mode = payload.work_mode

    await db.commit()
    await db.refresh(pref)
    return AlertPreferencesResponse.model_validate(pref)


@router.post("/test-send", response_model=TestAlertResponse)
async def send_test_alert(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> TestAlertResponse:
    """Send a sample alert to the user's configured email and/or Telegram channel."""
    pref = await _get_or_create_preferences(db, current_user)

    # Use user's top actual job match if available, otherwise send a realistic sample
    row = (
        await db.execute(
            select(UserJobMatch, Job)
            .join(Job, UserJobMatch.job_id == Job.id)
            .where(UserJobMatch.user_id == current_user.id)
            .order_by(UserJobMatch.match_score.desc())
            .limit(1)
        )
    ).first()

    if row:
        match, job = row
        sample_items = [
            {
                "title": job.title,
                "company": job.company,
                "location": job.location,
                "salary": job.salary,
                "source": job.source,
                "match_score": round(match.match_score, 1),
                "matched_skills": (match.matched_skills or [])[:5],
                "apply_url": job.apply_url,
            }
        ]
    else:
        sample_items = [
            {
                "title": "Senior Full-Stack Engineer (FastAPI + Next.js)",
                "company": "JobPulse Demo Corp",
                "location": "Bengaluru / Remote",
                "salary": "₹28L - ₹42L",
                "source": "linkedin",
                "match_score": 91.5,
                "matched_skills": ["Python", "FastAPI", "TypeScript", "Next.js", "PostgreSQL"],
                "apply_url": "https://www.linkedin.com/jobs/",
            }
        ]

    email_ok = False
    tg_ok = False
    details: List[str] = []

    if pref.email_enabled:
        html_body = render_digest_email_html(current_user.full_name, sample_items)
        email_ok, email_msg = await asyncio.to_thread(
            send_email_message,
            current_user.email,
            "JobPulse Test Alert: Sample Job Match",
            html_body,
        )
        details.append(f"Email: {email_msg}")
    else:
        details.append("Email: disabled in preferences")

    if pref.telegram_chat_id:
        tg_body = format_telegram_digest(sample_items)
        tg_ok, tg_msg = await asyncio.to_thread(
            send_telegram_message,
            pref.telegram_chat_id,
            tg_body,
        )
        details.append(f"Telegram: {tg_msg}")

    return TestAlertResponse(
        email_sent=email_ok,
        telegram_sent=tg_ok,
        details=" | ".join(details),
    )


@router.get("/logs", response_model=List[NotificationLogResponse])
async def list_notification_logs(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> List[NotificationLogResponse]:
    """Return recent alert delivery logs for the current user."""
    logs = (
        await db.execute(
            select(NotificationLog)
            .where(NotificationLog.user_id == current_user.id)
            .order_by(NotificationLog.sent_at.desc())
            .limit(50)
        )
    ).scalars().all()
    return [NotificationLogResponse.model_validate(log) for log in logs]
