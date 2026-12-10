from datetime import datetime
from typing import List, Optional
import uuid
from pydantic import BaseModel, Field


class EducationItem(BaseModel):
    degree: str = ""
    institution: str = ""
    year: Optional[str] = None


class ParsedResumeData(BaseModel):
    full_name: str = ""
    email: str = ""
    phone: str = ""
    target_roles: List[str] = Field(default_factory=list)
    skills: List[str] = Field(default_factory=list)
    experience_years: float = Field(default=0.0, ge=0.0, le=60.0)
    education: List[EducationItem] = Field(default_factory=list)
    preferred_locations: List[str] = Field(default_factory=list)
    summary: str = ""


class ResumeUpdateRequest(BaseModel):
    parsed_data: ParsedResumeData


class ResumeResponse(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    file_url: str
    file_name: str
    raw_text: str
    parsed_data: ParsedResumeData
    has_embedding: bool
    updated_at: datetime


class ResumePreviewMatch(BaseModel):
    job_id: uuid.UUID
    title: str
    company: str
    location: str
    source: str
    match_score: float
    matched_skills: List[str]
    missing_skills: List[str]
    apply_url: str


class ResumePreviewResponse(BaseModel):
    parsed_data: ParsedResumeData
    preview_matches: List[ResumePreviewMatch]
