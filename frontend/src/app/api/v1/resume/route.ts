import { NextResponse } from "next/server";
import { AuthError, jsonError, requireAuthUser } from "@/lib/server/auth";
import { dbQuery, toPgVector } from "@/lib/server/db";
import { generateProfileEmbedding } from "@/lib/server/gemini";
import { scoreAndUpsertMatches } from "@/lib/server/matching";
import type { ParsedResumeData } from "@/lib/types";

export const runtime = "nodejs";

interface ResumeRow {
  id: string;
  user_id: string;
  file_url: string;
  file_name: string;
  raw_text: string;
  parsed_data: ParsedResumeData;
  has_embedding: boolean;
  updated_at: string;
}

export async function GET(request: Request) {
  try {
    const user = await requireAuthUser(request);
    const res = await dbQuery<ResumeRow>(
      `SELECT id, user_id, file_url, file_name, raw_text, parsed_data,
              (embedding IS NOT NULL) AS has_embedding, updated_at
       FROM resumes WHERE user_id = $1 LIMIT 1`,
      [user.id]
    );
    if (res.rows.length === 0) {
      return jsonError("No resume uploaded yet.", 404);
    }
    return NextResponse.json(res.rows[0]);
  } catch (err) {
    if (err instanceof AuthError) return jsonError(err.message, err.status);
    return jsonError(err instanceof Error ? err.message : "Failed to load resume.", 500);
  }
}

export async function PUT(request: Request) {
  try {
    const user = await requireAuthUser(request);
    const body = (await request.json()) as { parsed_data?: ParsedResumeData };
    if (!body.parsed_data) {
      return jsonError("Missing parsed_data payload.", 400);
    }

    const existing = await dbQuery<{ id: string; raw_text: string }>(
      `SELECT id, raw_text FROM resumes WHERE user_id = $1 LIMIT 1`,
      [user.id]
    );
    if (existing.rows.length === 0) {
      return jsonError("Upload a resume before editing parsed fields.", 404);
    }

    const parsedData = body.parsed_data;
    const embedding = await generateProfileEmbedding(parsedData, existing.rows[0].raw_text);

    const updated = await dbQuery<ResumeRow>(
      `UPDATE resumes
       SET parsed_data = $1::jsonb,
           embedding = $2::vector,
           updated_at = NOW()
       WHERE user_id = $3
       RETURNING id, user_id, file_url, file_name, raw_text, parsed_data,
                 (embedding IS NOT NULL) AS has_embedding, updated_at`,
      [JSON.stringify(parsedData), toPgVector(embedding), user.id]
    );

    await scoreAndUpsertMatches(user.id, parsedData, embedding);
    return NextResponse.json(updated.rows[0]);
  } catch (err) {
    if (err instanceof AuthError) return jsonError(err.message, err.status);
    return jsonError(err instanceof Error ? err.message : "Failed to update resume.", 500);
  }
}
