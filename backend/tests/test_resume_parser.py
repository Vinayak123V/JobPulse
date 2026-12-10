from app.services.resume_parser import _fallback_parse_resume


def test_fallback_resume_parser_extracts_core_fields():
    sample_text = (
        "Aarav Sharma\n"
        "aarav.sharma@example.com | +91 98765 43210\n"
        "Senior Full Stack Engineer with 5.5 years of experience.\n"
        "Skills: Python, FastAPI, Next.js, TypeScript, PostgreSQL, Docker, AWS.\n"
        "Preferred Location: Bengaluru, Remote\n"
    )
    parsed = _fallback_parse_resume(sample_text)
    assert parsed.email == "aarav.sharma@example.com"
    assert parsed.experience_years == 5.5
    assert "Python" in parsed.skills
    assert "FastAPI" in parsed.skills
    assert "Next.js" in parsed.skills
    assert "Bengaluru" in parsed.preferred_locations
