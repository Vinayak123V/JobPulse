import { NextResponse } from "next/server";
import { AuthError, jsonError, requireAuthUser } from "@/lib/server/auth";
import { fetchAcrossPlatforms, persistDeduplicatedJobs } from "@/lib/server/connectors";
import { dbQuery } from "@/lib/server/db";
import { generateProfileEmbedding } from "@/lib/server/gemini";
import { scoreAndUpsertMatches } from "@/lib/server/matching";
import type { ParsedResumeData } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const user = await requireAuthUser(request);

    const resumeRes = await dbQuery<{
      parsed_data: ParsedResumeData;
      raw_text: string;
      embedding: string | null;
    }>(
      `SELECT parsed_data, raw_text, embedding::text FROM resumes WHERE user_id = $1 LIMIT 1`,
      [user.id]
    );
    if (resumeRes.rows.length === 0) {
      return jsonError(
        "Please upload your resume first so we know which roles to search.",
        400
      );
    }

    const resume = resumeRes.rows[0];
    const prefRes = await dbQuery<{ preferred_locations: string[] }>(
      `SELECT preferred_locations FROM alert_preferences WHERE user_id = $1 LIMIT 1`,
      [user.id]
    );

    const parsed = resume.parsed_data || ({} as ParsedResumeData);
    const queries = parsed.target_roles?.length ? parsed.target_roles : ["Software Engineer"];
    const prefLocs = prefRes.rows[0]?.preferred_locations;
    const locations =
      prefLocs && prefLocs.length > 0
        ? prefLocs
        : parsed.preferred_locations?.length
        ? parsed.preferred_locations
        : ["Remote"];

    const rawJobs = await fetchAcrossPlatforms(
      queries,
      locations,
      15,
      parsed.skills || []
    );
    const batch = await persistDeduplicatedJobs(rawJobs);

    const embedding = await generateProfileEmbedding(parsed, resume.raw_text);
    const matches_computed = await scoreAndUpsertMatches(user.id, parsed, embedding);

    return NextResponse.json({
      fetched_count: batch.fetched_count,
      new_jobs_inserted: batch.new_jobs_inserted,
      deduplicated_count: batch.deduplicated_count,
      matches_computed,
    });
  } catch (err) {
    if (err instanceof AuthError) return jsonError(err.message, err.status);
    console.error("Refresh jobs error:", err);
    return jsonError(
      err instanceof Error ? err.message : "Failed to refresh jobs.",
      500
    );
  }
}
