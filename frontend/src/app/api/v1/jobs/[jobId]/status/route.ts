import { NextResponse } from "next/server";
import { AuthError, jsonError, requireAuthUser } from "@/lib/server/auth";
import { dbQuery } from "@/lib/server/db";
import type { JobStatus } from "@/lib/types";

export const runtime = "nodejs";

const ALLOWED_STATUSES: JobStatus[] = ["new", "saved", "applied", "dismissed"];

export async function PATCH(
  request: Request,
  context: { params: Promise<{ jobId: string }> }
) {
  try {
    const user = await requireAuthUser(request);
    const { jobId } = await context.params;
    const body = (await request.json()) as { status?: JobStatus };
    const nextStatus = body.status;

    if (!nextStatus || !ALLOWED_STATUSES.includes(nextStatus)) {
      return jsonError("Invalid job status.", 400);
    }

    const updated = await dbQuery<{ job_id: string; status: JobStatus }>(
      `UPDATE user_job_matches
       SET status = $1
       WHERE user_id = $2 AND job_id = $3
       RETURNING job_id, status`,
      [nextStatus, user.id, jobId]
    );

    if (updated.rows.length === 0) {
      return jsonError("Job match not found for this user.", 404);
    }

    return NextResponse.json(updated.rows[0]);
  } catch (err) {
    if (err instanceof AuthError) return jsonError(err.message, err.status);
    return jsonError(
      err instanceof Error ? err.message : "Failed to update job status.",
      500
    );
  }
}
