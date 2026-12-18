import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { getEnv } from "@/lib/env";
import { getWearable } from "@/lib/wearable";

export const maxDuration = 60;

/**
 * PUBLIC route (listed in the proxy's PUBLIC_PATHS). The bearer CRON_SECRET is
 * its authentication, so it deliberately does not call requireSession().
 * Vercel Cron sends GET requests.
 */
function authorized(req: Request): boolean {
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${getEnv().CRON_SECRET}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(req: Request) {
  if (!authorized(req)) return new NextResponse("Unauthorized", { status: 401 });

  return NextResponse.json(await getWearable().cronSync(getDb()));
}
