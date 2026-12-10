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


class IndeedConnector(JobConnector):
    """Indeed job adapter supporting SearchAPI / SerpAPI + python-jobspy fallback."""

    source = "indeed"

    async def fetch_jobs(
        self,
        query: str,
        location: str,
        limit: int = 15,
    ) -> List[NormalizedJob]:
        if settings.SEARCHAPI_API_KEY:
            jobs = await self._fetch_from_searchapi(query, location, limit)
            if jobs:
                return jobs

        if settings.SERPAPI_API_KEY:
            jobs = await self._fetch_from_serpapi(query, location, limit)
            if jobs:
                return jobs

        if settings.ENABLE_SCRAPER_FALLBACK:
            return await fetch_via_jobspy("indeed", "indeed", query, location, limit)

        return []

    async def _fetch_from_searchapi(
        self, query: str, location: str, limit: int
    ) -> List[NormalizedJob]:
        params = {
            "engine": "google_jobs",
            "q": f"{query} indeed",
            "location": location or "Remote",
            "api_key": settings.SEARCHAPI_API_KEY,
        }
        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.get("https://www.searchapi.io/api/v1/search", params=params)
                resp.raise_for_status()
                data = resp.json()
        except Exception as exc:
            logger.warning("SearchAPI Indeed fetch failed: %s", exc)
            return []

        return self._parse_google_jobs_payload(data.get("jobs") or [], location, limit)

    async def _fetch_from_serpapi(
        self, query: str, location: str, limit: int
    ) -> List[NormalizedJob]:
        params = {
            "engine": "google_jobs",
            "q": f"{query} site:indeed.com OR site:indeed.co.in",
            "location": location or "India",
            "api_key": settings.SERPAPI_API_KEY,
        }
        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.get("https://serpapi.com/search.json", params=params)
                resp.raise_for_status()
                data = resp.json()
        except Exception as exc:
            logger.warning("SerpAPI Indeed fetch failed: %s", exc)
            return []

        return self._parse_google_jobs_payload(data.get("jobs_results") or [], location, limit)

    def _parse_google_jobs_payload(
        self, items: list, default_location: str, limit: int
    ) -> List[NormalizedJob]:
        results: List[NormalizedJob] = []
        for item in items[:limit]:
            title = (item.get("title") or "").strip()
            company = (item.get("company_name") or "").strip()
            apply_opts = item.get("apply_options") or []
            apply_url = (apply_opts[0].get("link") if apply_opts else item.get("share_link")) or ""
            if not title or not company or not apply_url:
                continue
            loc = (item.get("location") or default_location or "Remote").strip()
            desc = (item.get("description") or title).strip()
            ext = item.get("detected_extensions") or {}
            results.append(
                NormalizedJob(
                    external_id=str(item.get("job_id") or hashlib.md5(apply_url.encode()).hexdigest()),
                    source="indeed",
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
