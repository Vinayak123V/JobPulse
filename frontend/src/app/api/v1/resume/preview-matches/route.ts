import path from "path";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/server/auth";
import { dbQuery, toPgVector } from "@/lib/server/db";
import {
  extractResumeText,
  generateProfileEmbedding,
  parseResumeWithGemini,
} from "@/lib/server/gemini";
import { computeHybridMatchScore, computeSkillOverlap } from "@/lib/server/matching";

export const runtime = "nodejs";

const MAX_BYTES = Number(process.env.MAX_RESUME_SIZE_MB || "5") * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return jsonError("Missing resume file.", 400);
    }

    const fileName = path.basename(file.name || "resume.pdf");
    const lower = fileName.toLowerCase();
    if (!lower.endsWith(".pdf") && !lower.endsWith(".docx")) {
      return jsonError("Only .pdf and .docx files are supported.", 400);
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.length === 0 || buffer.length > MAX_BYTES) {
      return jsonError("File must be non-empty and under 5MB.", 400);
    }

    let rawText = "";
    try {
      rawText = await extractResumeText(buffer, fileName);
    } catch {
      rawText = "";
    }

    const parsed_data = await parseResumeWithGemini(
      rawText,
      lower.endsWith(".pdf") ? buffer : undefined
    );
    const embedding = await generateProfileEmbedding(parsed_data, rawText);

    const { rows } = await dbQuery<{
      id: string;
      title: string;
      company: string;
      location: string;
      source: string;
      description: string;
      apply_url: string;
      cosine_sim: number;
    }>(
      `SELECT id, title, company, location, source, description, apply_url,
              (1.0 - (embedding <=> $1::vector)) AS cosine_sim
       FROM jobs
       WHERE embedding IS NOT NULL
       ORDER BY embedding <=> $1::vector ASC
       LIMIT 6`,
      [toPgVector(embedding)]
    );

    const preview_matches = rows
      .map((job) => {
        const { ratio, matched, missing } = computeSkillOverlap(
          parsed_data.skills || [],
          job.description,
          job.title
        );
        const { totalPct } = computeHybridMatchScore(Number(job.cosine_sim) || 0, ratio);
        return {
          job_id: job.id,
          title: job.title,
          company: job.company,
          location: job.location,
          source: job.source,
          match_score: totalPct,
          matched_skills: matched,
          missing_skills: missing,
          apply_url: job.apply_url,
        };
      })
      .sort((a, b) => b.match_score - a.match_score);

    return NextResponse.json({ parsed_data, preview_matches });
  } catch (err) {
    console.error("Preview matches error:", err);
    return jsonError(
      err instanceof Error ? err.message : "Failed to preview resume matches.",
      500
    );
  }
}
