from datetime import datetime, timezone

from app.services.connectors.aggregator import deduplicate_normalized_jobs
from app.services.connectors.base import NormalizedJob, compute_content_hash


def test_content_hash_normalizes_corporate_suffixes_and_punctuation():
    h1 = compute_content_hash("Acme Corp., Inc.", "Senior Python Developer!", "Bengaluru, Karnataka")
    h2 = compute_content_hash("Acme", "Senior Python Developer", "Bengaluru")
    assert h1 == h2


def test_deduplicate_merges_cross_platform_sources():
    now = datetime.now(timezone.utc)
    job_li = NormalizedJob(
        external_id="li-1",
        source="linkedin",
        title="Backend Engineer",
        company="Razorpay Pvt. Ltd.",
        location="Bengaluru",
        job_type="Full-time",
        salary_range=None,
        description="Short desc",
        apply_url="https://linkedin.com/jobs/1",
        posted_at=now,
    )
    job_naukri = NormalizedJob(
        external_id="nk-99",
        source="naukri",
        title="Backend Engineer",
        company="Razorpay",
        location="Bengaluru, IN",
        job_type="Full-time",
        salary_range="25-35 LPA",
        description="Much more detailed backend engineer description requiring Python, FastAPI, PostgreSQL.",
        apply_url="https://naukri.com/job/99",
        posted_at=now,
    )

    unique, seen_map, dup_count = deduplicate_normalized_jobs([job_li, job_naukri])
    assert len(unique) == 1
    assert dup_count == 1
    assert set(seen_map[unique[0].content_hash]) == {"linkedin", "naukri"}
    assert "FastAPI" in unique[0].description
