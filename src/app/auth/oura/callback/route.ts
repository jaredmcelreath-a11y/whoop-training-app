import { NextResponse, connection, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { getDb } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { saveOuraConnection } from "@/lib/oura/connection";
import { OURA_API_BASE, exchangeOuraCode } from "@/lib/oura/oauth";

/**
 * PUBLIC path (listed in the proxy's PUBLIC_PATHS) so Oura's redirect reaches it; it checks the
 * session itself, then the state cookie, then exchanges the code.
 */
function bad(message: string, status = 400) {
  const res = new NextResponse(message, { status });
  res.cookies.delete("oura_state");
  return res;
}

export async function GET(req: NextRequest) {
  await connection();
  if (!(await requireSession())) return new NextResponse("Unauthorized", { status: 401 });
  const params = req.nextUrl.searchParams;
  if (params.get("error")) return bad("Oura authorization was denied or failed");
  const state = params.get("state");
  const code = params.get("code");
  const expected = (await cookies()).get("oura_state")?.value;
  if (!state || !expected || state !== expected) return bad("State mismatch");
  if (!code) return bad("Missing authorization code");

  try {
    const tokens = await exchangeOuraCode(code);
    // The user id is only a label; a failed lookup doesn't block the connection.
    let userId: string | null = null;
    try {
      const info = await fetch(`${OURA_API_BASE}/usercollection/personal_info`, {
        headers: { Authorization: `Bearer ${tokens.accessToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (info.ok) {
        const j = (await info.json()) as { id?: unknown };
        if (typeof j.id === "string") userId = j.id;
      }
    } catch {
      userId = null;
    }
    await saveOuraConnection(getDb(), tokens, userId);
  } catch (e) {
    console.error("Oura connect failed", e);
    return bad("Oura connect failed", 502);
  }

  const res = NextResponse.redirect(new URL("/?connected=1", req.nextUrl));
  res.cookies.delete("oura_state");
  return res;
}
