import { NextResponse } from "next/server";
import { dbQuery, getDbDiagnostics } from "@/lib/server/db";

export const runtime = "nodejs";

export async function GET() {
  try {
    await dbQuery("SELECT 1");
    return NextResponse.json({ status: "ok", service: "JobPulse", database: "connected" });
  } catch (err) {
    return NextResponse.json(
      {
        status: "error",
        service: "JobPulse",
        detail: err instanceof Error ? err.message : "Database unavailable",
        target: getDbDiagnostics(),
      },
      { status: 500 }
    );
  }
}
