from datetime import datetime
from typing import List, Literal, Optional
import uuid
from pydantic import BaseModel, Field

AlertFrequency = Literal["instant", "daily_digest", "weekly"]
WorkModePreference = Literal["any", "remote", "hybrid", "onsite"]


class AlertPreferencesUpdate(BaseModel):
    email_enabled: bool = True
    telegram_chat_id: Optional[str] = Field(default=None, max_length=64)
    frequency: AlertFrequency = "daily_digest"
    min_match_score: int = Field(default=70, ge=0, le=100)
    preferred_locations: List[str] = Field(default_factory=list)
    expected_salary_min: Optional[int] = Field(default=None, ge=0)
    expected_salary_max: Optional[int] = Field(default=None, ge=0)
    work_mode: WorkModePreference = "any"


class AlertPreferencesResponse(AlertPreferencesUpdate):
    user_id: uuid.UUID
    updated_at: datetime

    model_config = {"from_attributes": True}


class NotificationLogResponse(BaseModel):
    id: uuid.UUID
    job_id: uuid.UUID
    channel: str
    status: str
    error_message: Optional[str] = None
    sent_at: datetime

    model_config = {"from_attributes": True}


class TestAlertResponse(BaseModel):
    email_sent: bool
    telegram_sent: bool
    details: str
