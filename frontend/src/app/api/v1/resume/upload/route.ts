import crypto from "crypto";
import path from "path";
import { NextResponse } from "next/server";
import { AuthError, jsonError, requireAuthUser } from "@/lib/server/auth";
import { dbQuery, toPgVector } from "@/lib/server/db";
import {
  extractResumeText,
  generateProfileEmbedding,
  parseResumeWithGemini,
} from "@/lib/server/gemini";
import { scoreAndUpsertMatches } from "@/lib/server/matching";
import type { ParsedResumeData } from "@/lib/types";

export const runtime = "nodejs";

const MAX_BYTES = Number(process.env.MAX_RESUME_SIZE_MB || "5") * 1024 * 1024;

export async function POST(request: Request) {
  try {
    const user = await requireAuthUser(request);
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return jsonError("Missing resume file in form upload.", 400);
    }

    const fileName = path.basename(file.name || "resume.pdf");
    const lower = fileName.toLowerCase();
    if (!lower.endsWith(".pdf") && !lower.endsWith(".docx")) {
      return jsonError(
        "Unsupported file type. Only .pdf and .docx resumes are allowed.",
        400
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (buffer.length === 0) {
      return jsonError("Uploaded file is empty.", 400);
    }
    if (buffer.length > MAX_BYTES) {
      return jsonError("Resume exceeds maximum size of 5MB.", 413);
    }

    let rawText = "";
    try {
      rawText = await extractResumeText(buffer, fileName);
    } catch (err) {
      if (!lower.endsWith(".pdf") || !process.env.GEMINI_API_KEY?.trim()) {
        return jsonError(
          `Failed to extract text from document: ${
            err instanceof Error ? err.message : "Invalid file"
          }`,
          400
        );
      }
    }

    const parsedData: ParsedResumeData = await parseResumeWithGemini(
      rawText,
      lower.endsWith(".pdf") ? buffer : undefined
    );
    const normalizedText =
      rawText ||
      `${parsedData.full_name}\n${parsedData.summary}\nSkills: ${parsedData.skills.join(", ")}`;
    const embedding = await generateProfileEmbedding(parsedData, normalizedText);
    const fileUrl = `db://resumes/${user.id}/${fileName}`;

    const upserted = await dbQuery<{
      id: string;
      user_id: string;
      file_url: string;
      file_name: string;
      raw_text: string;
      parsed_data: ParsedResumeData;
      has_embedding: boolean;
      updated_at: string;
    }>(
      `INSERT INTO resumes (id, user_id, file_url, file_name, raw_text, parsed_data, embedding, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::vector, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         file_url = EXCLUDED.file_url,
         file_name = EXCLUDED.file_name,
         raw_text = EXCLUDED.raw_text,
         parsed_data = EXCLUDED.parsed_data,
         embedding = EXCLUDED.embedding,
         updated_at = NOW()
       RETURNING id, user_id, file_url, file_name, raw_text, parsed_data,
                 (embedding IS NOT NULL) AS has_embedding, updated_at`,
      [
        crypto.randomUUID(),
        user.id,
        fileUrl,
        fileName,
        normalizedText,
        JSON.stringify(parsedData),
        toPgVector(embedding),
      ]
    );

    if (parsedData.preferred_locations?.length > 0) {
      await dbQuery(
        `UPDATE alert_preferences
         SET preferred_locations = $1::jsonb
         WHERE user_id = $2
           AND (preferred_locations IS NULL OR jsonb_array_length(preferred_locations) = 0)`,
        [JSON.stringify(parsedData.preferred_locations), user.id]
      );
    }

    await scoreAndUpsertMatches(user.id, parsedData, embedding);
    return NextResponse.json(upserted.rows[0]);
  } catch (err) {
    if (err instanceof AuthError) return jsonError(err.message, err.status);
    console.error("Resume upload error:", err);
    return jsonError(
      err instanceof Error ? err.message : "Failed to upload resume.",
      500
    );
  }
}
