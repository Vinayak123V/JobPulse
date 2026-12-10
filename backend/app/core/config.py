from functools import lru_cache
from typing import List
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse
from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Application
    APP_NAME: str = "JobPulse"
    APP_ENV: str = "development"
    DEBUG: bool = True
    API_V1_PREFIX: str = "/api/v1"
    FRONTEND_URL: str = "http://localhost:3000"
    BACKEND_CORS_ORIGINS: List[str] = ["http://localhost:3000", "http://127.0.0.1:3000"]

    @field_validator("BACKEND_CORS_ORIGINS", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: str | List[str]) -> List[str]:
        if isinstance(value, str):
            cleaned = value.strip()
            if cleaned.startswith("["):
                import json
                return json.loads(cleaned)
            return [origin.strip() for origin in cleaned.split(",") if origin.strip()]
        return value

    # Database
    DATABASE_URL: str = "postgresql+asyncpg://jobpulse:jobpulse_secret@localhost:5432/jobpulse"
    SYNC_DATABASE_URL: str = "postgresql+psycopg://jobpulse:jobpulse_secret@localhost:5432/jobpulse"

    # Redis & Celery
    REDIS_URL: str = "redis://localhost:6379/0"
    CELERY_BROKER_URL: str = "redis://localhost:6379/0"
    CELERY_RESULT_BACKEND: str = "redis://localhost:6379/1"
    JOB_FETCH_INTERVAL_HOURS: int = 4

    # Security & JWT
    JWT_SECRET_KEY: str = "change-me-to-a-long-random-secret-key-in-production"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440
    PASSWORD_RESET_TOKEN_EXPIRE_MINUTES: int = 30

    # File Storage
    UPLOAD_DIR: str = "./uploads"
    MAX_RESUME_SIZE_MB: int = 5

    # AI & Embeddings (Gemini)
    GEMINI_API_KEY: str = ""
    GEMINI_PARSER_MODEL: str = "gemini-3.5-flash-lite"
    GEMINI_EMBEDDING_MODEL: str = "gemini-embedding-001"
    EMBEDDING_DIMENSION: int = 768

    # Job Aggregation APIs
    SERPAPI_API_KEY: str = ""
    APIFY_API_TOKEN: str = ""
    SEARCHAPI_API_KEY: str = ""
    ENABLE_SCRAPER_FALLBACK: bool = True
    JOB_FETCH_RESULTS_PER_PLATFORM: int = 15

    # Email Notifications
    RESEND_API_KEY: str = ""
    EMAIL_FROM: str = "JobPulse Alerts <alerts@jobpulse.dev>"
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_USE_TLS: bool = True

    # Telegram Notifications
    TELEGRAM_BOT_TOKEN: str = ""

    @model_validator(mode="after")
    def normalize_cloud_settings(self) -> "Settings":
        """Normalize cloud Postgres URLs (postgres:// -> asyncpg/psycopg) and CORS origins."""
        raw_db = self.DATABASE_URL.strip()
        if raw_db.startswith("postgres://"):
            raw_db = raw_db.replace("postgres://", "postgresql+asyncpg://", 1)
        elif raw_db.startswith("postgresql://"):
            raw_db = raw_db.replace("postgresql://", "postgresql+asyncpg://", 1)

        default_sync = "postgresql+psycopg://jobpulse:jobpulse_secret@localhost:5432/jobpulse"
        raw_sync = self.SYNC_DATABASE_URL.strip()
        # Derive SYNC_DATABASE_URL before stripping asyncpg-incompatible query params like sslmode
        if (not raw_sync or raw_sync == default_sync) and "@localhost:" not in raw_db and "@127.0.0.1:" not in raw_db:
            self.SYNC_DATABASE_URL = raw_db.replace("postgresql+asyncpg://", "postgresql+psycopg://", 1)
        elif raw_sync.startswith("postgres://"):
            self.SYNC_DATABASE_URL = raw_sync.replace("postgres://", "postgresql+psycopg://", 1)
        elif raw_sync.startswith("postgresql://"):
            self.SYNC_DATABASE_URL = raw_sync.replace("postgresql://", "postgresql+psycopg://", 1)
        elif raw_sync.startswith("postgresql+asyncpg://"):
            self.SYNC_DATABASE_URL = raw_sync.replace("postgresql+asyncpg://", "postgresql+psycopg://", 1)

        # asyncpg rejects `sslmode=` and `channel_binding=` query params; translate to `ssl=require`
        parsed_db = urlparse(raw_db)
        if parsed_db.query:
            params = dict(parse_qsl(parsed_db.query))
            sslmode = params.pop("sslmode", None)
            params.pop("channel_binding", None)
            if sslmode and sslmode != "disable" and "ssl" not in params:
                params["ssl"] = "require"
            raw_db = urlunparse(parsed_db._replace(query=urlencode(params)))
        self.DATABASE_URL = raw_db

        frontend_origin = self.FRONTEND_URL.rstrip("/")
        if frontend_origin and frontend_origin not in self.BACKEND_CORS_ORIGINS:
            self.BACKEND_CORS_ORIGINS = [*self.BACKEND_CORS_ORIGINS, frontend_origin]
        return self


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()


settings = get_settings()
