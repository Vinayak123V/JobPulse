from app.services.matching import compute_hybrid_match_score, compute_skill_overlap


def test_skill_overlap_identifies_matched_and_missing_skills():
    user_skills = ["Python", "FastAPI", "PostgreSQL", "Docker"]
    job_desc = "Looking for an engineer skilled in Python, FastAPI, PostgreSQL, Kubernetes, and Redis."

    ratio, matched, missing = compute_skill_overlap(user_skills, job_desc, "Senior Backend Engineer")
    assert "Python" in matched
    assert "FastAPI" in matched
    assert "PostgreSQL" in matched
    assert "Kubernetes" in missing
    assert "Redis" in missing
    assert abs(ratio - 0.6) < 1e-6


def test_hybrid_match_score_weighting_60_40():
    total, sem_pct, skill_pct = compute_hybrid_match_score(0.85, 0.50)
    assert sem_pct == 85.0
    assert skill_pct == 50.0
    # 0.60 * 85 + 0.40 * 50 = 51 + 20 = 71.0
    assert total == 71.0
