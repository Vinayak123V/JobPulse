from celery import Celery
from celery.schedules import crontab

from app.core.config import settings

celery_app = Celery(
    "jobpulse",
    broker=settings.CELERY_BROKER_URL,
    backend=settings.CELERY_RESULT_BACKEND,
    include=["app.workers.tasks"],
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
    worker_prefetch_multiplier=1,
    beat_schedule={
        # Primary scheduled worker running every 4 hours: fetch, deduplicate, score, and dispatch instant alerts
        "fetch-score-and-notify-every-4-hours": {
            "task": "app.workers.tasks.fetch_score_and_notify_all_users",
            "schedule": crontab(minute=0, hour=f"*/{settings.JOB_FETCH_INTERVAL_HOURS}"),
        },
        # Daily digest every day at 08:00 UTC
        "send-daily-digest-alerts": {
            "task": "app.workers.tasks.send_scheduled_digests",
            "schedule": crontab(minute=0, hour=8),
            "args": ("daily_digest",),
        },
        # Weekly digest every Monday at 08:30 UTC
        "send-weekly-digest-alerts": {
            "task": "app.workers.tasks.send_scheduled_digests",
            "schedule": crontab(minute=30, hour=8, day_of_week="monday"),
            "args": ("weekly",),
        },
    },
)
