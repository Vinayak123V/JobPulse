from datetime import datetime, timezone
import hashlib
import logging
from typing import List

import httpx

from app.core.config import settings
from app.services.connectors.base import (
    JobConnector,
    NormalizedJob,
    fetch_via_jobspy,
    infer_work_mode,
)

logger = logging.getLogger(__name__)


class LinkedInConnector(JobConnector):
    """LinkedIn job adapter supporting Apify / SerpAPI + python-jobspy fallback."""

    source = "linkedin"

    async def fetch_jobs(
        self,
        query: str,
        location: str,
        limit: int = 15,
    ) -> List[NormalizedJob]:
        # 1. Primary: Apify LinkedIn Jobs Actor if configured
        if settings.APIFY_API_TOKEN:
            jobs = await self._fetch_from_apify(query, location, limit)
            if jobs:
                return jobs

        # 2. Secondary: SerpAPI Google Jobs filtered to LinkedIn
        if settings.SERPAPI_API_KEY:
            jobs = await self._fetch_from_serpapi(query, location, limit)
            if jobs:
                return jobs

        # 3. Fallback: python-jobspy open-source scraper
        if settings.ENABLE_SCRAPER_FALLBACK:
            return await fetch_via_jobspy("linkedin", "linkedin", query, location, limit)

        return []

    async def _fetch_from_apify(
        self, query: str, location: str, limit: int
    ) -> List[NormalizedJob]:
        url = "https://api.apify.com/v2/acts/curious_coder~linkedin-jobs-scraper/run-sync-get-dataset-items"
        params = {"token": settings.APIFY_API_TOKEN}
        payload = {
            "queries": [f"{query} {location}".strip()],
            "maxItems": limit,
        }
        try:
            async with httpx.AsyncClient(timeout=30.0) as client:
                resp = await client.post(url, params=params, json=payload)
                resp.raise_for_status()
                items = resp.json()
        except Exception as exc:
            logger.warning("Apify LinkedIn fetch failed: %s", exc)
            return []

        results: List[NormalizedJob] = []
        for item in items[:limit]:
            title = (item.get("title") or "").strip()
            company = (item.get("companyName") or item.get("company") or "").strip()
            apply_url = (item.get("link") or item.get("applyUrl") or "").strip()
            if not title or not company or not apply_url:
                continue
            loc = (item.get("location") or location or "Remote").strip()
            desc = (item.get("descriptionText") or item.get("description") or title).strip()
            results.append(
                NormalizedJob(
                    external_id=str(item.get("id") or hashlib.md5(apply_url.encode()).hexdigest()),
                    source="linkedin",
                    title=title,
                    company=company,
                    location=loc,
                    job_type=item.get("employmentType"),
                    salary_range=item.get("salary"),
                    description=desc,
                    apply_url=apply_url,
                    posted_at=datetime.now(timezone.utc),
                    work_mode=infer_work_mode(loc, title, desc),
                )
            )
        return results

    async def _fetch_from_serpapi(
        self, query: str, location: str, limit: int
    ) -> List[NormalizedJob]:
        params = {
            "engine": "google_jobs",
            "q": f"{query} site:linkedin.com/jobs",
            "location": location or "India",
            "api_key": settings.SERPAPI_API_KEY,
        }
        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.get("https://serpapi.com/search.json", params=params)
                resp.raise_for_status()
                data = resp.json()
        except Exception as exc:
            logger.warning("SerpAPI LinkedIn fetch failed: %s", exc)
            return []

        results: List[NormalizedJob] = []
        for item in (data.get("jobs_results") or [])[:limit]:
            title = (item.get("title") or "").strip()
            company = (item.get("company_name") or "").strip()
            apply_opts = item.get("apply_options") or []
            apply_url = (apply_opts[0].get("link") if apply_opts else item.get("share_link")) or ""
            if not title or not company or not apply_url:
                continue
            loc = (item.get("location") or location or "Remote").strip()
            desc = (item.get("description") or title).strip()
            ext = item.get("detected_extensions") or {}
            results.append(
                NormalizedJob(
                    external_id=str(item.get("job_id") or hashlib.md5(apply_url.encode()).hexdigest()),
                    source="linkedin",
                    title=title,
                    company=company,
                    location=loc,
                    job_type=ext.get("schedule_type"),
                    salary_range=ext.get("salary"),
                    description=desc,
                    apply_url=apply_url,
                    posted_at=datetime.now(timezone.utc),
                    work_mode=infer_work_mode(loc, title, desc),
                )
            )
        return results
