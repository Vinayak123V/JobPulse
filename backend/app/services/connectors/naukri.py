from datetime import datetime, timezone
import hashlib
import logging
from typing import List
from urllib.parse import quote_plus

import httpx

from app.core.config import settings
from app.services.connectors.base import JobConnector, NormalizedJob, infer_work_mode

logger = logging.getLogger(__name__)


class NaukriConnector(JobConnector):
    """Naukri.com job adapter supporting Apify / SerpAPI + direct public endpoint fallback."""

    source = "naukri"

    async def fetch_jobs(
        self,
        query: str,
        location: str,
        limit: int = 15,
    ) -> List[NormalizedJob]:
        if settings.APIFY_API_TOKEN:
            jobs = await self._fetch_from_apify(query, location, limit)
            if jobs:
                return jobs

        if settings.SERPAPI_API_KEY:
            jobs = await self._fetch_from_serpapi(query, location, limit)
            if jobs:
                return jobs

        if settings.ENABLE_SCRAPER_FALLBACK:
            return await self._fetch_from_naukri_api(query, location, limit)

        return []

    async def _fetch_from_apify(
        self, query: str, location: str, limit: int
    ) -> List[NormalizedJob]:
        url = "https://api.apify.com/v2/acts/bebity~naukri-jobs-scraper/run-sync-get-dataset-items"
        params = {"token": settings.APIFY_API_TOKEN}
        payload = {"keyword": query, "location": location, "maxJobs": limit}
        try:
            async with httpx.AsyncClient(timeout=30.0) as client:
                resp = await client.post(url, params=params, json=payload)
                resp.raise_for_status()
                items = resp.json()
        except Exception as exc:
            logger.warning("Apify Naukri fetch failed: %s", exc)
            return []

        results: List[NormalizedJob] = []
        for item in items[:limit]:
            title = (item.get("title") or "").strip()
            company = (item.get("companyName") or item.get("company") or "").strip()
            apply_url = (item.get("jdURL") or item.get("url") or "").strip()
            if not title or not company or not apply_url:
                continue
            loc = (item.get("location") or location or "India").strip()
            desc = (item.get("jobDescription") or item.get("description") or title).strip()
            results.append(
                NormalizedJob(
                    external_id=str(item.get("jobId") or hashlib.md5(apply_url.encode()).hexdigest()),
                    source="naukri",
                    title=title,
                    company=company,
                    location=loc,
                    job_type="Full-time",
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
            "q": f"{query} site:naukri.com",
            "location": location or "India",
            "api_key": settings.SERPAPI_API_KEY,
        }
        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.get("https://serpapi.com/search.json", params=params)
                resp.raise_for_status()
                data = resp.json()
        except Exception as exc:
            logger.warning("SerpAPI Naukri fetch failed: %s", exc)
            return []

        results: List[NormalizedJob] = []
        for item in (data.get("jobs_results") or [])[:limit]:
            title = (item.get("title") or "").strip()
            company = (item.get("company_name") or "").strip()
            apply_opts = item.get("apply_options") or []
            apply_url = (apply_opts[0].get("link") if apply_opts else item.get("share_link")) or ""
            if not title or not company or not apply_url:
                continue
            loc = (item.get("location") or location or "India").strip()
            desc = (item.get("description") or title).strip()
            ext = item.get("detected_extensions") or {}
            results.append(
                NormalizedJob(
                    external_id=str(item.get("job_id") or hashlib.md5(apply_url.encode()).hexdigest()),
                    source="naukri",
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

    async def _fetch_from_naukri_api(
        self, query: str, location: str, limit: int
    ) -> List[NormalizedJob]:
        """Fetch job listings from Naukri's public search JSON endpoint."""
        keyword_slug = quote_plus(query)
        loc_slug = quote_plus(location or "India")
        url = (
            f"https://www.naukri.com/jobapi/v3/search?"
            f"noOfResults={limit}&urlType=search_by_key_loc&searchType=adv"
            f"&keyword={keyword_slug}&location={loc_slug}&pageNo=1"
        )
        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
            ),
            "appid": "109",
            "systemid": "Naukri",
            "Accept": "application/json",
        }
        try:
            async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
                resp = await client.get(url, headers=headers)
                if resp.status_code != 200:
                    logger.info("Naukri direct endpoint returned HTTP %s", resp.status_code)
                    return []
                payload = resp.json()
        except Exception as exc:
            logger.warning("Naukri fallback scrape failed: %s", exc)
            return []

        results: List[NormalizedJob] = []
        for item in (payload.get("jobDetails") or [])[:limit]:
            title = (item.get("title") or "").strip()
            company = (item.get("companyName") or "").strip()
            jd_url = (item.get("jdURL") or "").strip()
            apply_url = (
                jd_url
                if jd_url.startswith("http")
                else f"https://www.naukri.com{jd_url}" if jd_url else ""
            )
            if not title or not company or not apply_url:
                continue

            placeholders = item.get("placeholders") or []
            loc = location or "India"
            salary = None
            for ph in placeholders:
                if ph.get("type") == "location" and ph.get("label"):
                    loc = ph["label"]
                elif ph.get("type") == "salary" and ph.get("label"):
                    salary = ph["label"]

            tags = ", ".join(item.get("tagsAndSkills", "").split(","))
            desc_raw = item.get("jobDescription") or title
            description = f"{desc_raw}\nSkills: {tags}" if tags else desc_raw

            results.append(
                NormalizedJob(
                    external_id=str(item.get("jobId") or hashlib.md5(apply_url.encode()).hexdigest()),
                    source="naukri",
                    title=title,
                    company=company,
                    location=loc,
                    job_type="Full-time",
                    salary_range=salary,
                    description=description,
                    apply_url=apply_url,
                    posted_at=datetime.now(timezone.utc),
                    work_mode=infer_work_mode(loc, title, description),
                )
            )
        return results
