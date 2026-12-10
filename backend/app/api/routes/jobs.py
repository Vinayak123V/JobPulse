from datetime import datetime, timedelta, timezone
from typing import Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.models import AlertPreference, Job, Resume, User, UserJobMatch
from app.db.session import get_db
from app.schemas.job import (
    DashboardStats,
    JobFeedResponse,
    JobListingResponse,
    JobRefreshResponse,
    JobStatusUpdateRequest,
)
from app.services.connectors.aggregator import (
    fetch_across_platforms,
    persist_deduplicated_jobs_async,
)
from app.services.matching import score_and_upsert_matches_async

router = APIRouter(prefix="/jobs", tags=["Jobs"])


@router.get("", response_model=JobFeedResponse)
async def list_job_feed(
    source: Optional[str] = Query(default=None, pattern="^(linkedin|indeed|naukri)$"),
    min_score: float = Query(default=0.0, ge=0.0, le=100.0),
    days: Optional[int] = Query(default=None, ge=1, le=90),
    work_mode: Optional[str] = Query(default=None, pattern="^(remote|hybrid|onsite)$"),
    status_filter: Optional[str] = Query(default=None, alias="status", pattern="^(new|saved|applied|dismissed)$"),
    q: Optional[str] = Query(default=None, max_length=120),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> JobFeedResponse:
    """Return filtered, scored job matches and top dashboard statistics for the current user."""
    now = datetime.now(timezone.utc)
    today_start = now - timedelta(hours=24)

    # Stats queries
    total_matched = (
        await db.execute(
            select(func.count(UserJobMatch.id)).where(
                UserJobMatch.user_id == current_user.id,
                UserJobMatch.status != "dismissed",
            )
        )
    ).scalar_one()

    new_today = (
        await db.execute(
            select(func.count(UserJobMatch.id))
            .join(Job, UserJobMatch.job_id == Job.id)
            .where(
                UserJobMatch.user_id == current_user.id,
                UserJobMatch.status != "dismissed",
                Job.posted_at >= today_start,
            )
        )
    ).scalar_one()

    saved_jobs = (
        await db.execute(
            select(func.count(UserJobMatch.id)).where(
                UserJobMatch.user_id == current_user.id,
                UserJobMatch.status == "saved",
            )
        )
    ).scalar_one()

    applied_jobs = (
        await db.execute(
            select(func.count(UserJobMatch.id)).where(
                UserJobMatch.user_id == current_user.id,
                UserJobMatch.status == "applied",
            )
        )
    ).scalar_one()

    pref = (
        await db.execute(
            select(AlertPreference).where(AlertPreference.user_id == current_user.id)
        )
    ).scalar_one_or_none()
    alert_status = "Paused"
    if pref and (pref.email_enabled or pref.telegram_chat_id):
        label_map = {
            "instant": "Active (Instant)",
            "daily_digest": "Active (Daily Digest)",
            "weekly": "Active (Weekly)",
        }
        alert_status = label_map.get(pref.frequency, "Active")

    # Filtered feed query
    conditions = [
        UserJobMatch.user_id == current_user.id,
        UserJobMatch.match_score >= min_score,
    ]
    if status_filter:
        conditions.append(UserJobMatch.status == status_filter)
    else:
        conditions.append(UserJobMatch.status != "dismissed")

    if source:
        conditions.append(
            or_(
                Job.source == source,
                Job.also_seen_on.contains([source]),
            )
        )
    if work_mode:
        conditions.append(Job.work_mode == work_mode)
    if days:
        conditions.append(Job.posted_at >= now - timedelta(days=days))
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        conditions.append(
            or_(
                Job.title.ilike(pattern),
                Job.company.ilike(pattern),
                Job.location.ilike(pattern),
                Job.description.ilike(pattern),
            )
        )

    where_clause = and_(*conditions)
    total_filtered = (
        await db.execute(
            select(func.count(UserJobMatch.id))
            .join(Job, UserJobMatch.job_id == Job.id)
            .where(where_clause)
        )
    ).scalar_one()

    offset = (page - 1) * page_size
    rows = (
        await db.execute(
            select(UserJobMatch, Job)
            .join(Job, UserJobMatch.job_id == Job.id)
            .where(where_clause)
            .order_by(UserJobMatch.match_score.desc(), Job.posted_at.desc())
            .offset(offset)
            .limit(page_size)
        )
    ).all()

    items = [
        JobListingResponse(
            id=job.id,
            match_id=match.id,
            source=job.source,  # type: ignore[arg-type]
            external_id=job.external_id,
            content_hash=job.content_hash,
            title=job.title,
            company=job.company,
            location=job.location,
            job_type=job.job_type,
            work_mode=job.work_mode,
            description=job.description,
            apply_url=job.apply_url,
            salary=job.salary,
            also_seen_on=job.also_seen_on or [job.source],
            posted_at=job.posted_at,
            match_score=match.match_score,
            semantic_score=match.semantic_score,
            skill_score=match.skill_score,
            matched_skills=match.matched_skills or [],
            missing_skills=match.missing_skills or [],
            status=match.status,  # type: ignore[arg-type]
            notified_at=match.notified_at,
        )
        for match, job in rows
    ]

    return JobFeedResponse(
        stats=DashboardStats(
            total_matched_jobs=total_matched,
            new_today=new_today,
            saved_jobs=saved_jobs,
            applied_jobs=applied_jobs,
            platforms_monitored=["linkedin", "indeed", "naukri"],
            alert_status=alert_status,
        ),
        items=items,
        total=total_filtered,
        page=page,
        page_size=page_size,
    )


@router.post("/refresh", response_model=JobRefreshResponse)
async def refresh_jobs_for_user(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> JobRefreshResponse:
    """
    On-demand job fetch across LinkedIn, Indeed, and Naukri for the user's
    target roles & locations, followed by deduplication and vector scoring.
    """
    resume = (
        await db.execute(select(Resume).where(Resume.user_id == current_user.id))
    ).scalar_one_or_none()
    if not resume:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please upload your resume first so we know which roles to search.",
        )

    pref = (
        await db.execute(
            select(AlertPreference).where(AlertPreference.user_id == current_user.id)
        )
    ).scalar_one_or_none()

    parsed = resume.parsed_data or {}
    queries = parsed.get("target_roles") or ["Software Engineer"]
    locations = (
        (pref.preferred_locations if pref and pref.preferred_locations else None)
        or parsed.get("preferred_locations")
        or ["Remote"]
    )

    raw_jobs = await fetch_across_platforms(queries=queries, locations=locations)
    batch = await persist_deduplicated_jobs_async(db, raw_jobs)
    matches_computed = await score_and_upsert_matches_async(db, resume)

    return JobRefreshResponse(
        fetched_count=batch.fetched_count,
        new_jobs_inserted=batch.new_jobs_inserted,
        deduplicated_count=batch.deduplicated_count,
        matches_computed=matches_computed,
    )


@router.patch("/{job_id}/status")
async def update_job_status(
    job_id: uuid.UUID,
    payload: JobStatusUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Update a job match status ('new', 'saved', 'applied', 'dismissed')."""
    match = (
        await db.execute(
            select(UserJobMatch).where(
                UserJobMatch.user_id == current_user.id,
                UserJobMatch.job_id == job_id,
            )
        )
    ).scalar_one_or_none()

    if not match:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Job match not found for this user.",
        )

    match.status = payload.status
    await db.commit()
    return {"job_id": str(job_id), "status": match.status}
