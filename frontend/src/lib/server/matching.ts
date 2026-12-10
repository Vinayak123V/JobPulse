import crypto from "crypto";
import { dbQuery, toPgVector } from "./db";
import { KNOWN_SKILLS } from "./gemini";
import type { ParsedResumeData } from "@/lib/types";

const SEMANTIC_WEIGHT = 0.6;
const SKILL_WEIGHT = 0.4;

function escapeRegExp(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function extractJobSkills(description: string, title = ""): string[] {
  const corpus = `${title}\n${description}`.toLowerCase();
  return KNOWN_SKILLS.filter((skill) =>
    new RegExp(`(?<![a-z0-9])${escapeRegExp(skill.toLowerCase())}(?![a-z0-9])`).test(corpus)
  );
}

export function computeSkillOverlap(
  userSkills: string[],
  jobDescription: string,
  jobTitle = ""
): { ratio: number; matched: string[]; missing: string[] } {
  const normalizedUser = new Map<string, string>();
  for (const s of userSkills) {
    const trimmed = s.trim();
    if (trimmed) normalizedUser.set(trimmed.toLowerCase(), trimmed);
  }

  const requiredMap = new Map<string, string>();
  for (const s of extractJobSkills(jobDescription, jobTitle)) {
    requiredMap.set(s.toLowerCase(), s);
  }

  const corpus = `${jobTitle}\n${jobDescription}`.toLowerCase();
  for (const [norm, display] of normalizedUser.entries()) {
    if (!requiredMap.has(norm)) {
      const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(norm)}(?![a-z0-9])`);
      if (re.test(corpus)) {
        requiredMap.set(norm, display);
      }
    }
  }

  if (requiredMap.size === 0) {
    return { ratio: 0.5, matched: [], missing: [] };
  }

  const matched: string[] = [];
  const missing: string[] = [];
  for (const [normReq, displayReq] of requiredMap.entries()) {
    if (normalizedUser.has(normReq)) {
      matched.push(displayReq);
    } else {
      missing.push(displayReq);
    }
  }

  return {
    ratio: matched.length / requiredMap.size,
    matched,
    missing,
  };
}

export function computeHybridMatchScore(
  semanticSimilarity: number,
  skillRatio: number
): { totalPct: number; semanticPct: number; skillPct: number } {
  const semPct = Math.round(Math.max(0, Math.min(1, semanticSimilarity)) * 1000) / 10;
  const skillPct = Math.round(Math.max(0, Math.min(1, skillRatio)) * 1000) / 10;
  const totalPct = Math.round((SEMANTIC_WEIGHT * semPct + SKILL_WEIGHT * skillPct) * 10) / 10;
  return { totalPct, semanticPct: semPct, skillPct };
}

interface JobCandidateRow {
  id: string;
  title: string;
  description: string;
  cosine_sim: number;
}

export async function scoreAndUpsertMatches(
  userId: string,
  parsedData: ParsedResumeData,
  embedding: number[],
  limit = 200
): Promise<number> {
  const vecStr = toPgVector(embedding);
  const { rows } = await dbQuery<JobCandidateRow>(
    `SELECT id, title, description, (1.0 - (embedding <=> $1::vector)) AS cosine_sim
     FROM jobs
     WHERE embedding IS NOT NULL
     ORDER BY embedding <=> $1::vector ASC
     LIMIT $2`,
    [vecStr, limit]
  );

  const userSkills = parsedData.skills || [];
  let upserted = 0;

  for (const job of rows) {
    const { ratio, matched, missing } = computeSkillOverlap(
      userSkills,
      job.description,
      job.title
    );
    const { totalPct, semanticPct, skillPct } = computeHybridMatchScore(
      Number(job.cosine_sim) || 0,
      ratio
    );

    await dbQuery(
      `INSERT INTO user_job_matches (
         id, user_id, job_id, match_score, semantic_score, skill_score,
         matched_skills, missing_skills, status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, 'new')
       ON CONFLICT ON CONSTRAINT uq_user_job_match DO UPDATE SET
         match_score = EXCLUDED.match_score,
         semantic_score = EXCLUDED.semantic_score,
         skill_score = EXCLUDED.skill_score,
         matched_skills = EXCLUDED.matched_skills,
         missing_skills = EXCLUDED.missing_skills`,
      [
        crypto.randomUUID(),
        userId,
        job.id,
        totalPct,
        semanticPct,
        skillPct,
        JSON.stringify(matched),
        JSON.stringify(missing),
      ]
    );
    upserted += 1;
  }

  return upserted;
}
