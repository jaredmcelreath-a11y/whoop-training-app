import { NextResponse } from "next/server";
import { connection } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { buildAuthorizeUrl, makeState } from "@/lib/whoop/oauth";
import { appConfig } from "@/lib/app-config";

/** WHOOP routes exist only on a WHOOP deployment; elsewhere they are not found. */
const offWhoop = () => appConfig().wearable !== "whoop";

export async function GET() {
  await connection();
  if (offWhoop()) return new NextResponse("Not found", { status: 404 });
  if (!(await requireSession())) {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const state = makeState();
  const res = NextResponse.redirect(buildAuthorizeUrl(state));
  res.cookies.set("whoop_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
  return res;
}
