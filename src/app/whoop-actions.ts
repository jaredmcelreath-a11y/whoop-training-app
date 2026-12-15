"use server";

import { getDb } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { ensureFresh, type FreshResult } from "@/lib/whoop/ensure-fresh";

/**
 * Sync-on-open, run after Today is on screen so the page never waits on WHOOP. "failed" means a
 * WHOOP outage or error; the page keeps showing what is stored.
 */
export async function syncWhoopAction(): Promise<FreshResult | "failed"> {
  if (!(await requireSession())) return "failed";
  try {
    return await ensureFresh(getDb());
  } catch (err) {
    console.error("ensureFresh failed:", err);
    return "failed";
  }
}
