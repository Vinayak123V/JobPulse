from datetime import datetime
from typing import List, Literal, Optional
import uuid
from pydantic import BaseModel, Field

JobSource = Literal["linkedin", "indeed", "naukri"]
JobStatus = Literal["new", "saved", "applied", "dismissed"]
WorkMode = Literal["remote", "hybrid", "onsite"]


class JobListingResponse(BaseModel):
    id: uuid.UUID
    match_id: Optional[uuid.UUID] = None
    source: JobSource
    external_id: str
    content_hash: str
    title: str
    company: str
    location: str
    job_type: Optional[str] = None
    work_mode: str
    description: str
    apply_url: str
    salary: Optional[str] = None
    also_seen_on: List[str] = Field(default_factory=list)
    posted_at: datetime
    match_score: float = 0.0
    semantic_score: float = 0.0
    skill_score: float = 0.0
    matched_skills: List[str] = Field(default_factory=list)
    missing_skills: List[str] = Field(default_factory=list)
    status: JobStatus = "new"
    notified_at: Optional[datetime] = None


class DashboardStats(BaseModel):
    total_matched_jobs: int
    new_today: int
    saved_jobs: int
    applied_jobs: int
    platforms_monitored: List[str]
    alert_status: str


class JobFeedResponse(BaseModel):
    stats: DashboardStats
    items: List[JobListingResponse]
    total: int
    page: int
    page_size: int


class JobStatusUpdateRequest(BaseModel):
    status: JobStatus


class JobRefreshResponse(BaseModel):
    fetched_count: int
    new_jobs_inserted: int
    deduplicated_count: int
    matches_computed: int
