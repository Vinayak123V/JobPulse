import hashlib
import logging
import math
import re
from typing import List

from google import genai
from google.genai import types

from app.core.config import settings

logger = logging.getLogger(__name__)


def _l2_normalize(vector: List[float]) -> List[float]:
    """Normalize a vector to unit L2 length for cosine similarity."""
    norm = math.sqrt(sum(v * v for v in vector))
    if norm == 0.0:
        return vector
    return [v / norm for v in vector]


def _deterministic_local_embedding(text: str, dim: int) -> List[float]:
    """
    Create a deterministic bag-of-tokens hash projection when GEMINI_API_KEY is
    not configured (e.g. offline CI/dev). Real deployments should set GEMINI_API_KEY.
    """
    vec = [0.0] * dim
    tokens = re.findall(r"[a-z0-9\+\#\.]{2,}", text.lower())
    if not tokens:
        vec[0] = 1.0
        return vec
    for token in tokens:
        digest = hashlib.sha256(token.encode("utf-8")).digest()
        idx = int.from_bytes(digest[:4], "big") % dim
        sign = 1.0 if (digest[4] % 2 == 0) else -1.0
        vec[idx] += sign
    return _l2_normalize(vec)


def generate_embedding(text: str, task_type: str = "SEMANTIC_SIMILARITY") -> List[float]:
    """Generate a 768-dimensional semantic embedding using Google Gemini API."""
    cleaned = (text or "").strip()
    if not cleaned:
        return [0.0] * settings.EMBEDDING_DIMENSION

    if not settings.GEMINI_API_KEY:
        logger.warning("GEMINI_API_KEY not configured; using deterministic fallback embedding.")
        return _deterministic_local_embedding(cleaned, settings.EMBEDDING_DIMENSION)

    try:
        client = genai.Client(api_key=settings.GEMINI_API_KEY)
        response = client.models.embed_content(
            model=settings.GEMINI_EMBEDDING_MODEL,
            contents=cleaned[:12000],
            config=types.EmbedContentConfig(
                task_type=task_type,
                output_dimensionality=settings.EMBEDDING_DIMENSION,
            ),
        )
        values = list(response.embeddings[0].values)
        if len(values) != settings.EMBEDDING_DIMENSION:
            raise ValueError(
                f"Expected {settings.EMBEDDING_DIMENSION}-dim vector, got {len(values)}"
            )
        return _l2_normalize(values)
    except Exception as exc:
        logger.error("Gemini embedding generation failed (%s); falling back locally.", exc)
        return _deterministic_local_embedding(cleaned, settings.EMBEDDING_DIMENSION)
