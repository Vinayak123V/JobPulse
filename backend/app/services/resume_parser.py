import io
import json
import logging
import re
from typing import List

import docx
import fitz  # PyMuPDF
from google import genai
from google.genai import types

from app.core.config import settings
from app.schemas.resume import EducationItem, ParsedResumeData
from app.services.embeddings import generate_embedding

logger = logging.getLogger(__name__)

# Curated canonical skill vocabulary for fast local validation & fallback extraction
KNOWN_SKILLS = [
    "Python", "TypeScript", "JavaScript", "Java", "Go", "Rust", "C++", "C#", "SQL",
    "FastAPI", "Django", "Flask", "Node.js", "Express", "Next.js", "React", "Vue", "Angular",
    "Tailwind CSS", "PostgreSQL", "MySQL", "MongoDB", "Redis", "pgvector", "Elasticsearch",
    "Docker", "Kubernetes", "AWS", "GCP", "Azure", "Terraform", "CI/CD", "Git", "Linux",
    "Celery", "Kafka", "RabbitMQ", "GraphQL", "REST API", "gRPC", "Microservices",
    "PyTorch", "TensorFlow", "Scikit-learn", "LangChain", "OpenAI", "Gemini", "LLM", "NLP",
    "Pandas", "NumPy", "Spark", "Airflow", "Playwright", "Pytest", "Jest", "System Design",
    "Agile", "Leadership", "Communication",
]


def extract_text_from_bytes(content: bytes, filename: str) -> str:
    """Extract plain text from PDF (PyMuPDF) or DOCX (python-docx) bytes."""
    lower_name = filename.lower()
    if lower_name.endswith(".pdf"):
        text_parts: List[str] = []
        with fitz.open(stream=content, filetype="pdf") as pdf_doc:
            for page in pdf_doc:
                text_parts.append(page.get_text("text"))
        return "\n".join(part.strip() for part in text_parts if part.strip())

    if lower_name.endswith(".docx"):
        doc = docx.Document(io.BytesIO(content))
        paragraphs = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
        for table in doc.tables:
            for row in table.rows:
                row_text = " | ".join(cell.text.strip() for cell in row.cells if cell.text.strip())
                if row_text:
                    paragraphs.append(row_text)
        return "\n".join(paragraphs)

    raise ValueError(f"Unsupported file format for '{filename}'")


def _fallback_parse_resume(raw_text: str) -> ParsedResumeData:
    """Deterministic regex + keyword resume parser used when GEMINI_API_KEY is absent."""
    email_match = re.search(r"[\w.+-]+@[\w-]+\.[\w.-]+", raw_text)
    phone_match = re.search(r"(\+?\d[\d\s\-()]{8,16}\d)", raw_text)
    exp_match = re.search(r"(\d+(?:\.\d+)?)\+?\s*(?:years?|yrs?)\s+(?:of\s+)?experience", raw_text, re.I)

    lines = [line.strip() for line in raw_text.splitlines() if line.strip()]
    full_name = lines[0][:80] if lines and len(lines[0].split()) <= 5 else ""

    lowered = raw_text.lower()
    skills = [
        skill for skill in KNOWN_SKILLS
        if re.search(rf"(?<![a-z0-9]){re.escape(skill.lower())}(?![a-z0-9])", lowered)
    ]

    role_candidates = [
        "Software Engineer", "Backend Engineer", "Frontend Engineer",
        "Full Stack Engineer", "Data Scientist", "Machine Learning Engineer",
        "DevOps Engineer", "Product Manager", "AI Engineer",
    ]
    target_roles = [r for r in role_candidates if r.lower() in lowered] or ["Software Engineer"]

    location_candidates = ["Bengaluru", "Bangalore", "Mumbai", "Hyderabad", "Pune", "Remote", "Hybrid", "Delhi", "San Francisco", "New York"]
    preferred_locations = [loc for loc in location_candidates if loc.lower() in lowered] or ["Remote"]

    summary = " ".join(lines[:4])[:350]
    return ParsedResumeData(
        full_name=full_name,
        email=email_match.group(0) if email_match else "",
        phone=phone_match.group(0).strip() if phone_match else "",
        target_roles=target_roles,
        skills=skills,
        experience_years=float(exp_match.group(1)) if exp_match else 0.0,
        education=[EducationItem(degree="", institution="", year=None)] if "university" in lowered or "b.tech" in lowered else [],
        preferred_locations=preferred_locations,
        summary=summary,
    )


def parse_resume_with_llm(raw_text: str) -> ParsedResumeData:
    """Parse raw resume text into a strict ParsedResumeData JSON schema using Gemini."""
    if not raw_text.strip():
        raise ValueError("Resume contains no extractable text.")

    if not settings.GEMINI_API_KEY:
        logger.warning("GEMINI_API_KEY not configured; using heuristic resume parser.")
        return _fallback_parse_resume(raw_text)

    prompt = (
        "You are an expert technical recruiter and ATS parser. "
        "Extract structured candidate details from the resume text below into valid JSON "
        "matching the provided schema. Deduplicate skills, infer realistic target_roles "
        "(2 to 5 concise job titles), estimate total years of professional experience as a float, "
        "and write a concise 2-3 sentence professional bio in summary.\n\n"
        f"RESUME TEXT:\n{raw_text[:20000]}"
    )

    try:
        client = genai.Client(api_key=settings.GEMINI_API_KEY)
        response = client.models.generate_content(
            model=settings.GEMINI_PARSER_MODEL,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=ParsedResumeData,
                temperature=0.1,
            ),
        )
        payload = json.loads(response.text)
        return ParsedResumeData.model_validate(payload)
    except Exception as exc:
        logger.error("Gemini resume parsing failed (%s); falling back to heuristic parser.", exc)
        return _fallback_parse_resume(raw_text)


def build_profile_embedding_text(parsed: ParsedResumeData, raw_text: str = "") -> str:
    """Build normalized semantic text representation from parsed resume fields."""
    edu_text = "; ".join(
        f"{e.degree} {e.institution} {e.year or ''}".strip() for e in parsed.education
    )
    parts = [
        f"Target Roles: {', '.join(parsed.target_roles)}",
        f"Skills: {', '.join(parsed.skills)}",
        f"Experience Years: {parsed.experience_years}",
        f"Preferred Locations: {', '.join(parsed.preferred_locations)}",
        f"Summary: {parsed.summary}",
    ]
    if edu_text:
        parts.append(f"Education: {edu_text}")
    if raw_text:
        parts.append(f"Background: {raw_text[:2500]}")
    return "\n".join(parts)


def generate_profile_embedding(parsed: ParsedResumeData, raw_text: str = "") -> List[float]:
    """Generate the 768-dim vector embedding for a user's parsed resume profile."""
    text = build_profile_embedding_text(parsed, raw_text)
    return generate_embedding(text, task_type="SEMANTIC_SIMILARITY")
