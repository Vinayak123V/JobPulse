import { NextResponse } from "next/server";
import { AuthError, jsonError, requireAuthUser } from "@/lib/server/auth";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const user = await requireAuthUser(request);
    return NextResponse.json(user);
  } catch (err) {
    if (err instanceof AuthError) return jsonError(err.message, err.status);
    return jsonError("Authentication failed.", 500);
  }
}
