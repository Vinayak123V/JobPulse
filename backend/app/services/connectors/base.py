from abc import ABC, abstractmethod
import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import logging
import re
from typing import List, Literal, Optional

logger = logging.getLogger(__name__)

PlatformSource = Literal["linkedin", "indeed", "naukri"]

_CORP_SUFFIX_RE = re.compile(
    r"\b(inc|incorporated|llc|ltd|limited|pvt|private|corp|corporation|co|gmbh|technologies|solutions)\b\.?",
    re.IGNORECASE,
)


def normalize_text_component(value: str) -> str:
    """Normalize company, title, or location for deterministic deduplication."""
    text = (value or "").lower().strip()
    text = _CORP_SUFFIX_RE.sub("", text)
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def compute_content_hash(company: str, title: str, location: str) -> str:
    """
    Generate a deterministic SHA-256 hash using normalized
    (company_name + job_title + location) to deduplicate cross-platform jobs.
    """
    norm_company = normalize_text_component(company)
    norm_title = normalize_text_component(title)
    # Use city/primary location token so 'Bengaluru, KA' and 'Bengaluru' deduplicate cleanly
    primary_loc = normalize_text_component(location.split(",")[0] if location else "")
    canonical = f"{norm_company}|{norm_title}|{primary_loc}"
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def infer_work_mode(location: str, title: str, description: str) -> str:
    """Infer work mode ('remote', 'hybrid', 'onsite') from job metadata."""
    blob = f"{location} {title} {description[:500]}".lower()
    if "remote" in blob or "work from home" in blob or "wfh" in blob:
        return "remote"
    if "hybrid" in blob:
        return "hybrid"
    return "onsite"


@dataclass
class NormalizedJob:
    """Unified job schema produced by every platform JobConnector."""

    external_id: str
    source: PlatformSource
    title: str
    company: str
    location: str
    job_type: Optional[str]
    salary_range: Optional[str]
    description: str
    apply_url: str
    posted_at: datetime
    work_mode: str = "onsite"
    content_hash: str = field(default="")

    def __post_init__(self) -> None:
        if not self.work_mode:
            self.work_mode = infer_work_mode(self.location, self.title, self.description)
        if not self.content_hash:
            self.content_hash = compute_content_hash(self.company, self.title, self.location)


class JobConnector(ABC):
    """Abstract interface for platform-specific job aggregation adapters."""

    source: PlatformSource

    @abstractmethod
    async def fetch_jobs(
        self,
        query: str,
        location: str,
        limit: int = 15,
    ) -> List[NormalizedJob]:
        """Fetch and normalize jobs matching query & location from this platform."""
        raise NotImplementedError


async def fetch_via_jobspy(
    site_name: str,
    source_label: PlatformSource,
    query: str,
    location: str,
    limit: int = 15,
) -> List[NormalizedJob]:
    """
    Shared async wrapper around python-jobspy for LinkedIn and Indeed fallback scraping.
    """
    def _run_sync() -> List[NormalizedJob]:
        try:
            from jobspy import scrape_jobs  # type: ignore
        except ImportError:
            logger.warning("python-jobspy is not installed; skipping %s fallback.", site_name)
            return []

        try:
            df = scrape_jobs(
                site_name=[site_name],
                search_term=query,
                location=location or "Remote",
                results_wanted=limit,
                hours_old=168,
                country_indeed="India" if any(
                    c in (location or "").lower()
                    for c in ["bengaluru", "bangalore", "mumbai", "hyderabad", "pune", "delhi", "india"]
                ) else "USA",
            )
        except Exception as exc:
            logger.warning("jobspy scrape failed for %s (%s): %s", site_name, query, exc)
            return []

        results: List[NormalizedJob] = []
        if df is None or df.empty:
            return results

        for _, row in df.iterrows():
            title = str(row.get("title") or "").strip()
            company = str(row.get("company") or "Confidential").strip()
            apply_url = str(row.get("job_url") or row.get("job_url_direct") or "").strip()
            if not title or not apply_url:
                continue

            loc = str(row.get("location") or location or "Remote").strip()
            desc = str(row.get("description") or f"{title} at {company} ({loc})").strip()
            min_amt = row.get("min_amount")
            max_amt = row.get("max_amount")
            currency = str(row.get("currency") or "").strip()
            salary_range = None
            if min_amt and str(min_amt) != "nan":
                salary_range = (
                    f"{currency} {int(float(min_amt)):,} - {int(float(max_amt)):,}".strip()
                    if max_amt and str(max_amt) != "nan"
                    else f"{currency} {int(float(min_amt)):,}+".strip()
                )

            raw_posted = row.get("date_posted")
            posted_at = datetime.now(timezone.utc)
            if raw_posted and str(raw_posted) not in ("nan", "NaT", "None"):
                try:
                    posted_at = datetime.fromisoformat(str(raw_posted)).replace(tzinfo=timezone.utc)
                except ValueError:
                    pass

            job_type = str(row.get("job_type") or "").strip() or None
            is_remote = bool(row.get("is_remote")) if "is_remote" in row else False
            work_mode = "remote" if is_remote else infer_work_mode(loc, title, desc)

            results.append(
                NormalizedJob(
                    external_id=str(row.get("id") or hashlib.md5(apply_url.encode()).hexdigest()),
                    source=source_label,
                    title=title,
                    company=company,
                    location=loc,
                    job_type=job_type,
                    salary_range=salary_range,
                    description=desc,
                    apply_url=apply_url,
                    posted_at=posted_at,
                    work_mode=work_mode,
                )
            )
        return results

    return await asyncio.to_thread(_run_sync)
