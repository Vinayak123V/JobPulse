import asyncio
import uuid

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.config import settings
from app.db.models import AlertPreference, Job, Resume, User
from app.db.session import get_db
from app.schemas.resume import (
    ParsedResumeData,
    ResumePreviewMatch,
    ResumePreviewResponse,
    ResumeResponse,
    ResumeUpdateRequest,
)
from app.services.matching import (
    compute_hybrid_match_score,
    compute_skill_overlap,
    score_and_upsert_matches_async,
)
from app.services.resume_parser import (
    extract_text_from_bytes,
    generate_profile_embedding,
    parse_resume_with_llm,
)
from app.services.storage import ALLOWED_EXTENSIONS, save_resume_upload

router = APIRouter(prefix="/resume", tags=["Resume"])


def _to_resume_response(resume: Resume) -> ResumeResponse:
    return ResumeResponse(
        id=resume.id,
        user_id=resume.user_id,
        file_url=resume.file_url,
        file_name=resume.file_name,
        raw_text=resume.raw_text,
        parsed_data=ParsedResumeData.model_validate(resume.parsed_data or {}),
        has_embedding=resume.embedding is not None,
        updated_at=resume.updated_at,
    )


@router.get("", response_model=ResumeResponse)
async def get_my_resume(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ResumeResponse:
    """Return the authenticated user's uploaded resume and parsed fields."""
    resume = (
        await db.execute(select(Resume).where(Resume.user_id == current_user.id))
    ).scalar_one_or_none()
    if not resume:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No resume uploaded yet.",
        )
    return _to_resume_response(resume)


@router.post("/upload", response_model=ResumeResponse)
async def upload_resume(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ResumeResponse:
    """Upload a PDF/DOCX resume, extract & parse via Gemini, embed, and score jobs."""
    saved_path, content, original_filename = await save_resume_upload(file, current_user.id)

    try:
        raw_text = await asyncio.to_thread(extract_text_from_bytes, content, original_filename)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Failed to extract text from document: {exc}",
        ) from exc

    if not raw_text.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No readable text found inside the uploaded resume.",
        )

    parsed_data = await asyncio.to_thread(parse_resume_with_llm, raw_text)
    embedding = await asyncio.to_thread(generate_profile_embedding, parsed_data, raw_text)
    parsed_dict = parsed_data.model_dump()

    upsert_stmt = (
        pg_insert(Resume)
        .values(
            id=uuid.uuid4(),
            user_id=current_user.id,
            file_url=str(saved_path),
            file_name=original_filename,
            raw_text=raw_text,
            parsed_data=parsed_dict,
            embedding=embedding,
        )
        .on_conflict_do_update(
            index_elements=[Resume.user_id],
            set_={
                "file_url": str(saved_path),
                "file_name": original_filename,
                "raw_text": raw_text,
                "parsed_data": parsed_dict,
                "embedding": embedding,
            },
        )
    )
    await db.execute(upsert_stmt)

    # Seed preferred locations on alert preferences if user hasn't configured them yet
    pref = (
        await db.execute(
            select(AlertPreference).where(AlertPreference.user_id == current_user.id)
        )
    ).scalar_one_or_none()
    if pref and not pref.preferred_locations and parsed_data.preferred_locations:
        pref.preferred_locations = parsed_data.preferred_locations

    await db.commit()

    resume = (
        await db.execute(select(Resume).where(Resume.user_id == current_user.id))
    ).scalar_one()
    await score_and_upsert_matches_async(db, resume)

    return _to_resume_response(resume)


@router.put("", response_model=ResumeResponse)
async def update_parsed_resume(
    payload: ResumeUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ResumeResponse:
    """Save manually edited resume fields/skills, regenerate embedding, and re-score matches."""
    resume = (
        await db.execute(select(Resume).where(Resume.user_id == current_user.id))
    ).scalar_one_or_none()
    if not resume:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Upload a resume before editing parsed fields.",
        )

    parsed_dict = payload.parsed_data.model_dump()
    new_embedding = await asyncio.to_thread(
        generate_profile_embedding, payload.parsed_data, resume.raw_text
    )
    resume.parsed_data = parsed_dict
    resume.embedding = new_embedding
    await db.commit()
    await db.refresh(resume)

    await score_and_upsert_matches_async(db, resume)
    return _to_resume_response(resume)


@router.post("/preview-matches", response_model=ResumePreviewResponse)
async def preview_resume_matches(
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
) -> ResumePreviewResponse:
    """
    Public Landing Page CTA endpoint: parse an uploaded PDF/DOCX in-memory
    and preview top semantic matches from aggregated jobs using pgvector.
    """
    filename = file.filename or "resume.pdf"
    if not any(filename.lower().endswith(ext) for ext in ALLOWED_EXTENSIONS):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only .pdf and .docx files are supported.",
        )

    content = await file.read()
    if not content or len(content) > settings.MAX_RESUME_SIZE_MB * 1024 * 1024:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"File must be non-empty and under {settings.MAX_RESUME_SIZE_MB}MB.",
        )

    raw_text = await asyncio.to_thread(extract_text_from_bytes, content, filename)
    if not raw_text.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Could not extract readable text from resume.",
        )

    parsed_data = await asyncio.to_thread(parse_resume_with_llm, raw_text)
    embedding = await asyncio.to_thread(generate_profile_embedding, parsed_data, raw_text)

    distance_expr = Job.embedding.cosine_distance(embedding)
    rows = (
        await db.execute(
            select(Job, (1.0 - distance_expr).label("cosine_sim"))
            .where(Job.embedding.is_not(None))
            .order_by(distance_expr.asc())
            .limit(6)
        )
    ).all()

    preview_matches = []
    for job, cosine_sim in rows:
        ratio, matched, missing = compute_skill_overlap(
            parsed_data.skills, job.description, job.title
        )
        total_score, _, _ = compute_hybrid_match_score(float(cosine_sim or 0.0), ratio)
        preview_matches.append(
            ResumePreviewMatch(
                job_id=job.id,
                title=job.title,
                company=job.company,
                location=job.location,
                source=job.source,
                match_score=total_score,
                matched_skills=matched,
                missing_skills=missing,
                apply_url=job.apply_url,
            )
        )

    preview_matches.sort(key=lambda m: m.match_score, reverse=True)
    return ResumePreviewResponse(parsed_data=parsed_data, preview_matches=preview_matches)
