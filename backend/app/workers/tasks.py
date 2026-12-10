import asyncio
import logging
from typing import List, Set

from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.db.models import AlertPreference, Job, Resume, User, UserJobMatch
from app.db.session import SyncSessionLocal
from app.services.connectors.aggregator import (
    fetch_across_platforms,
    persist_deduplicated_jobs_sync,
)
from app.services.matching import score_and_upsert_matches_sync
from app.services.notifications import dispatch_alerts_for_user_sync
from app.workers.celery_app import celery_app

logger = logging.getLogger(__name__)


def _filter_matches_for_user_alert(
    db,
    user: User,
    pref: AlertPreference,
) -> list[tuple[UserJobMatch, Job]]:
    """Query un-notified user job matches meeting threshold and preference filters."""
    stmt = (
        select(UserJobMatch, Job)
        .join(Job, UserJobMatch.job_id == Job.id)
        .where(
            UserJobMatch.user_id == user.id,
            UserJobMatch.notified_at.is_(None),
            UserJobMatch.status != "dismissed",
            UserJobMatch.match_score >= pref.min_match_score,
        )
        .order_by(UserJobMatch.match_score.desc())
        .limit(20)
    )
    rows = db.execute(stmt).all()
    filtered: list[tuple[UserJobMatch, Job]] = []

    pref_locations = [loc.lower() for loc in (pref.preferred_locations or []) if loc.strip()]
    for match, job in rows:
        if pref.work_mode != "any" and job.work_mode != pref.work_mode:
            continue
        if pref_locations:
            job_loc = (job.location or "").lower()
            if not any(loc in job_loc or loc == "remote" and job.work_mode == "remote" for loc in pref_locations):
                continue
        filtered.append((match, job))
    return filtered


@celery_app.task(name="app.workers.tasks.fetch_score_and_notify_all_users")
def fetch_score_and_notify_all_users() -> dict:
    """
    Periodic 4-hour background pipeline:
    1. Collect target roles & locations from active users.
    2. Fetch jobs across LinkedIn, Indeed, and Naukri and deduplicate.
    3. Compute hybrid match scores (60% vector + 40% skill overlap) per user.
    4. Dispatch immediate alerts for users configured with frequency='instant'.
    """
    with SyncSessionLocal() as db:
        users: List[User] = (
            db.execute(
                select(User)
                .options(selectinload(User.resume), selectinload(User.alert_preference))
            )
            .scalars()
            .all()
        )
        active_users = [u for u in users if u.resume is not None and u.resume.embedding is not None]
        if not active_users:
            logger.info("No users with embedded resumes found; skipping job fetch cycle.")
            return {"status": "skipped", "reason": "no_active_resumes"}

        roles_pool: Set[str] = set()
        locations_pool: Set[str] = set()
        for u in active_users:
            parsed = u.resume.parsed_data or {}
            for role in parsed.get("target_roles", [])[:2]:
                if role.strip():
                    roles_pool.add(role.strip())
            pref_locs = (
                u.alert_preference.preferred_locations
                if u.alert_preference and u.alert_preference.preferred_locations
                else parsed.get("preferred_locations", [])
            )
            for loc in pref_locs[:2]:
                if loc.strip():
                    locations_pool.add(loc.strip())

        raw_jobs = asyncio.run(
            fetch_across_platforms(
                queries=list(roles_pool) or ["Software Engineer"],
                locations=list(locations_pool) or ["Remote"],
            )
        )
        batch_result = persist_deduplicated_jobs_sync(db, raw_jobs)

        total_matches = 0
        alerts_sent = 0
        for user in active_users:
            matched_count = score_and_upsert_matches_sync(
                db=db,
                resume=user.resume,
                job_ids=batch_result.inserted_job_ids or None,
            )
            total_matches += matched_count

            pref = user.alert_preference
            if pref and pref.frequency == "instant" and (pref.email_enabled or pref.telegram_chat_id):
                pending = _filter_matches_for_user_alert(db, user, pref)
                alerts_sent += dispatch_alerts_for_user_sync(
                    db=db,
                    user=user,
                    matches_with_jobs=pending,
                    email_enabled=pref.email_enabled,
                    telegram_chat_id=pref.telegram_chat_id,
                )

        summary = {
            "fetched": batch_result.fetched_count,
            "inserted": batch_result.new_jobs_inserted,
            "deduplicated": batch_result.deduplicated_count,
            "matches_updated": total_matches,
            "instant_alerts_dispatched": alerts_sent,
        }
        logger.info("Job fetch & score cycle complete: %s", summary)
        return summary


@celery_app.task(name="app.workers.tasks.send_scheduled_digests")
def send_scheduled_digests(frequency: str) -> dict:
    """Send daily_digest or weekly job alert emails & Telegram messages."""
    with SyncSessionLocal() as db:
        users: List[User] = (
            db.execute(
                select(User)
                .join(AlertPreference, AlertPreference.user_id == User.id)
                .where(AlertPreference.frequency == frequency)
                .options(selectinload(User.alert_preference))
            )
            .scalars()
            .all()
        )
        dispatched = 0
        for user in users:
            pref = user.alert_preference
            if not pref or (not pref.email_enabled and not pref.telegram_chat_id):
                continue
            pending = _filter_matches_for_user_alert(db, user, pref)
            dispatched += dispatch_alerts_for_user_sync(
                db=db,
                user=user,
                matches_with_jobs=pending,
                email_enabled=pref.email_enabled,
                telegram_chat_id=pref.telegram_chat_id,
            )

        logger.info("Scheduled %s digest complete: %s job alerts sent.", frequency, dispatched)
        return {"frequency": frequency, "alerts_dispatched": dispatched}
