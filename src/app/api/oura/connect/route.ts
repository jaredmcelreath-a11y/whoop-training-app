import { NextResponse, connection } from "next/server";
import { appConfig } from "@/lib/app-config";
import { requireSession } from "@/lib/auth/session";
import { buildOuraAuthorizeUrl } from "@/lib/oura/oauth";
import { makeState } from "@/lib/whoop/oauth";

/** Starts Oura OAuth. Exists only on an Oura deployment. */
export async function GET() {
  await connection();
  if (appConfig().wearable !== "oura") return new NextResponse("Not found", { status: 404 });
  if (!(await requireSession())) return new NextResponse("Unauthorized", { status: 401 });
  const state = makeState();
  const res = NextResponse.redirect(buildOuraAuthorizeUrl(state));
  res.cookies.set("oura_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
  return res;
}
