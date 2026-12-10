import math
import re
from typing import Iterable, List, Tuple
import uuid

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from app.db.models import Job, Resume, UserJobMatch
from app.services.resume_parser import KNOWN_SKILLS

SEMANTIC_WEIGHT = 0.60
SKILL_WEIGHT = 0.40


def extract_job_skills(description: str, title: str = "") -> List[str]:
    """Extract canonical required skills mentioned in a job title and description."""
    corpus = f"{title}\n{description}".lower()
    found: List[str] = []
    for skill in KNOWN_SKILLS:
        pattern = rf"(?<![a-z0-9]){re.escape(skill.lower())}(?![a-z0-9])"
        if re.search(pattern, corpus):
            found.append(skill)
    return found


def compute_cosine_similarity(vec_a: List[float] | None, vec_b: List[float] | None) -> float:
    """Compute cosine similarity clamped to [0.0, 1.0]."""
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return 0.0
    dot = sum(a * b for a, b in zip(vec_a, vec_b))
    norm_a = math.sqrt(sum(a * a for a in vec_a))
    norm_b = math.sqrt(sum(b * b for b in vec_b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    similarity = dot / (norm_a * norm_b)
    return max(0.0, min(1.0, similarity))


def compute_skill_overlap(
    user_skills: Iterable[str],
    job_description: str,
    job_title: str = "",
) -> Tuple[float, List[str], List[str]]:
    """
    Compare candidate skills against job requirements.
    Returns (skill_overlap_ratio [0..1], matched_skills, missing_skills).
    """
    normalized_user_map = {s.strip().lower(): s.strip() for s in user_skills if s.strip()}
    required_skills = extract_job_skills(job_description, job_title)

    # Also check user's custom skills directly in job description even if outside KNOWN_SKILLS
    corpus = f"{job_title}\n{job_description}".lower()
    required_lower = {s.lower(): s for s in required_skills}
    for norm_skill, original_skill in normalized_user_map.items():
        if norm_skill not in required_lower:
            pattern = rf"(?<![a-z0-9]){re.escape(norm_skill)}(?![a-z0-9])"
            if re.search(pattern, corpus):
                required_lower[norm_skill] = original_skill

    if not required_lower:
        return 0.5, [], []

    matched: List[str] = []
    missing: List[str] = []
    for norm_req, display_req in required_lower.items():
        if norm_req in normalized_user_map:
            matched.append(display_req)
        else:
            missing.append(display_req)

    ratio = len(matched) / len(required_lower)
    return ratio, matched, missing


def compute_hybrid_match_score(
    semantic_similarity: float,
    skill_ratio: float,
) -> Tuple[float, float, float]:
    """
    Calculate Match Score (0-100%) using:
      60% cosine similarity + 40% exact skill overlap ratio.
    Returns (total_pct, semantic_pct, skill_pct).
    """
    semantic_pct = round(max(0.0, min(1.0, semantic_similarity)) * 100.0, 1)
    skill_pct = round(max(0.0, min(1.0, skill_ratio)) * 100.0, 1)
    total_pct = round((SEMANTIC_WEIGHT * semantic_pct) + (SKILL_WEIGHT * skill_pct), 1)
    return total_pct, semantic_pct, skill_pct


def _build_match_upsert_stmt(
    user_id: uuid.UUID,
    job: Job,
    cosine_sim: float,
    user_skills: List[str],
):
    """Build an idempotent PostgreSQL upsert statement for a scored UserJobMatch."""
    skill_ratio, matched, missing = compute_skill_overlap(
        user_skills, job.description, job.title
    )
    total_score, sem_pct, skill_pct = compute_hybrid_match_score(cosine_sim, skill_ratio)
    return (
        pg_insert(UserJobMatch)
        .values(
            id=uuid.uuid4(),
            user_id=user_id,
            job_id=job.id,
            match_score=total_score,
            semantic_score=sem_pct,
            skill_score=skill_pct,
            matched_skills=matched,
            missing_skills=missing,
            status="new",
        )
        .on_conflict_do_update(
            constraint="uq_user_job_match",
            set_={
                "match_score": total_score,
                "semantic_score": sem_pct,
                "skill_score": skill_pct,
                "matched_skills": matched,
                "missing_skills": missing,
            },
        )
    )


async def score_and_upsert_matches_async(
    db: AsyncSession,
    resume: Resume,
    limit: int = 200,
) -> int:
    """
    Query top candidate jobs using pgvector cosine distance (<=>), compute hybrid
    match scores with skill gap badges, and upsert into user_job_matches.
    """
    if resume.embedding is None:
        return 0

    user_skills: List[str] = resume.parsed_data.get("skills", [])
    embedding_list = [float(x) for x in resume.embedding]

    # Native pgvector cosine similarity query (1 - cosine_distance)
    distance_expr = Job.embedding.cosine_distance(embedding_list)
    stmt = (
        select(Job, (1.0 - distance_expr).label("cosine_sim"))
        .where(Job.embedding.is_not(None))
        .order_by(distance_expr.asc())
        .limit(limit)
    )
    rows = (await db.execute(stmt)).all()

    upserted = 0
    for job, cosine_sim in rows:
        upsert_stmt = _build_match_upsert_stmt(
            resume.user_id, job, float(cosine_sim or 0.0), user_skills
        )
        await db.execute(upsert_stmt)
        upserted += 1

    await db.commit()
    return upserted


def score_and_upsert_matches_sync(
    db: Session,
    resume: Resume,
    job_ids: List[uuid.UUID] | None = None,
    limit: int = 200,
) -> int:
    """
    Synchronous matching routine for Celery workers using pgvector cosine similarity.
    """
    if resume.embedding is None:
        return 0

    user_skills: List[str] = resume.parsed_data.get("skills", [])
    embedding_list = [float(x) for x in resume.embedding]
    distance_expr = Job.embedding.cosine_distance(embedding_list)

    stmt = select(Job, (1.0 - distance_expr).label("cosine_sim")).where(Job.embedding.is_not(None))
    if job_ids:
        stmt = stmt.where(Job.id.in_(job_ids))
    stmt = stmt.order_by(distance_expr.asc()).limit(limit)

    rows = db.execute(stmt).all()
    upserted = 0
    for job, cosine_sim in rows:
        upsert_stmt = _build_match_upsert_stmt(
            resume.user_id, job, float(cosine_sim or 0.0), user_skills
        )
        db.execute(upsert_stmt)
        upserted += 1

    db.commit()
    return upserted
