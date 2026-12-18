"use server";

import { getDb } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { getWearable, type FreshResult } from "@/lib/wearable";

/**
 * Sync-on-open, run after Today is on screen so the page never waits on the wearable. "failed"
 * means an outage or error; the page keeps showing what is stored.
 */
export async function syncWearableAction(): Promise<FreshResult | "failed"> {
  if (!(await requireSession())) return "failed";
  try {
    return await getWearable().ensureFresh(getDb());
  } catch (err) {
    console.error("ensureFresh failed:", err);
    return "failed";
  }
}
