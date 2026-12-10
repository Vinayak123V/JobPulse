import asyncio
from dataclasses import dataclass
import logging
from typing import Dict, List, Sequence
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.models import Job
from app.services.connectors.base import JobConnector, NormalizedJob
from app.services.connectors.indeed import IndeedConnector
from app.services.connectors.linkedin import LinkedInConnector
from app.services.connectors.naukri import NaukriConnector
from app.services.embeddings import generate_embedding

logger = logging.getLogger(__name__)


@dataclass
class AggregatedBatchResult:
    fetched_count: int
    new_jobs_inserted: int
    deduplicated_count: int
    inserted_job_ids: List[uuid.UUID]


def get_default_connectors() -> List[JobConnector]:
    """Return active platform connectors for LinkedIn, Indeed, and Naukri."""
    return [LinkedInConnector(), IndeedConnector(), NaukriConnector()]


def deduplicate_normalized_jobs(
    jobs: Sequence[NormalizedJob],
) -> tuple[List[NormalizedJob], Dict[str, List[str]], int]:
    """
    Merge duplicate listings across platforms using deterministic content_hash.
    Returns (unique_jobs, also_seen_on_map, duplicates_merged_count).
    """
    by_hash: Dict[str, NormalizedJob] = {}
    seen_sources: Dict[str, List[str]] = {}
    duplicates = 0

    for job in jobs:
        h = job.content_hash
        if h not in by_hash:
            by_hash[h] = job
            seen_sources[h] = [job.source]
        else:
            duplicates += 1
            if job.source not in seen_sources[h]:
                seen_sources[h].append(job.source)
            # Keep the richer job description if duplicate has more detail
            if len(job.description) > len(by_hash[h].description):
                by_hash[h] = job

    return list(by_hash.values()), seen_sources, duplicates


async def fetch_across_platforms(
    queries: Sequence[str],
    locations: Sequence[str],
    per_platform_limit: int | None = None,
) -> List[NormalizedJob]:
    """Concurrently query LinkedIn, Indeed, and Naukri across target roles & locations."""
    limit = per_platform_limit or settings.JOB_FETCH_RESULTS_PER_PLATFORM
    connectors = get_default_connectors()

    safe_queries = list(dict.fromkeys(q.strip() for q in queries if q.strip()))[:3] or ["Software Engineer"]
    safe_locations = list(dict.fromkeys(loc.strip() for loc in locations if loc.strip()))[:2] or ["Remote"]

    tasks = [
        connector.fetch_jobs(query=q, location=loc, limit=limit)
        for connector in connectors
        for q in safe_queries
        for loc in safe_locations
    ]
    batches = await asyncio.gather(*tasks, return_exceptions=True)

    collected: List[NormalizedJob] = []
    for batch in batches:
        if isinstance(batch, Exception):
            logger.warning("Connector task raised error: %s", batch)
            continue
        collected.extend(batch)
    return collected


def _build_job_embedding_text(job: NormalizedJob) -> str:
    return (
        f"Title: {job.title}\n"
        f"Company: {job.company}\n"
        f"Location: {job.location}\n"
        f"Work Mode: {job.work_mode}\n"
        f"Description: {job.description[:4000]}"
    )


async def persist_deduplicated_jobs_async(
    db: AsyncSession,
    raw_jobs: Sequence[NormalizedJob],
) -> AggregatedBatchResult:
    """Deduplicate jobs, generate embeddings for new listings, and upsert into PostgreSQL."""
    unique_jobs, seen_map, in_memory_dups = deduplicate_normalized_jobs(raw_jobs)
    if not unique_jobs:
        return AggregatedBatchResult(0, 0, 0, [])

    hashes = [j.content_hash for j in unique_jobs]
    existing_rows = (
        await db.execute(select(Job).where(Job.content_hash.in_(hashes)))
    ).scalars().all()
    existing_by_hash = {job.content_hash: job for job in existing_rows}

    inserted_ids: List[uuid.UUID] = []
    db_dups = 0

    for nj in unique_jobs:
        sources_list = seen_map.get(nj.content_hash, [nj.source])
        if nj.content_hash in existing_by_hash:
            db_dups += 1
            existing = existing_by_hash[nj.content_hash]
            merged_sources = list(dict.fromkeys([*(existing.also_seen_on or [existing.source]), *sources_list]))
            existing.also_seen_on = merged_sources
            continue

        emb = await asyncio.to_thread(
            generate_embedding, _build_job_embedding_text(nj), "SEMANTIC_SIMILARITY"
        )
        new_job = Job(
            id=uuid.uuid4(),
            source=nj.source,
            external_id=nj.external_id,
            content_hash=nj.content_hash,
            title=nj.title,
            company=nj.company,
            location=nj.location,
            job_type=nj.job_type,
            work_mode=nj.work_mode,
            description=nj.description,
            apply_url=nj.apply_url,
            salary=nj.salary_range,
            also_seen_on=sources_list,
            posted_at=nj.posted_at,
            embedding=emb,
        )
        db.add(new_job)
        inserted_ids.append(new_job.id)

    await db.commit()
    return AggregatedBatchResult(
        fetched_count=len(raw_jobs),
        new_jobs_inserted=len(inserted_ids),
        deduplicated_count=in_memory_dups + db_dups,
        inserted_job_ids=inserted_ids,
    )


def persist_deduplicated_jobs_sync(
    db: Session,
    raw_jobs: Sequence[NormalizedJob],
) -> AggregatedBatchResult:
    """Synchronous version for Celery background tasks."""
    unique_jobs, seen_map, in_memory_dups = deduplicate_normalized_jobs(raw_jobs)
    if not unique_jobs:
        return AggregatedBatchResult(0, 0, 0, [])

    hashes = [j.content_hash for j in unique_jobs]
    existing_rows = db.execute(select(Job).where(Job.content_hash.in_(hashes))).scalars().all()
    existing_by_hash = {job.content_hash: job for job in existing_rows}

    inserted_ids: List[uuid.UUID] = []
    db_dups = 0

    for nj in unique_jobs:
        sources_list = seen_map.get(nj.content_hash, [nj.source])
        if nj.content_hash in existing_by_hash:
            db_dups += 1
            existing = existing_by_hash[nj.content_hash]
            merged_sources = list(dict.fromkeys([*(existing.also_seen_on or [existing.source]), *sources_list]))
            existing.also_seen_on = merged_sources
            continue

        emb = generate_embedding(_build_job_embedding_text(nj), "SEMANTIC_SIMILARITY")
        new_job = Job(
            id=uuid.uuid4(),
            source=nj.source,
            external_id=nj.external_id,
            content_hash=nj.content_hash,
            title=nj.title,
            company=nj.company,
            location=nj.location,
            job_type=nj.job_type,
            work_mode=nj.work_mode,
            description=nj.description,
            apply_url=nj.apply_url,
            salary=nj.salary_range,
            also_seen_on=sources_list,
            posted_at=nj.posted_at,
            embedding=emb,
        )
        db.add(new_job)
        inserted_ids.append(new_job.id)

    db.commit()
    return AggregatedBatchResult(
        fetched_count=len(raw_jobs),
        new_jobs_inserted=len(inserted_ids),
        deduplicated_count=in_memory_dups + db_dups,
        inserted_job_ids=inserted_ids,
    )
