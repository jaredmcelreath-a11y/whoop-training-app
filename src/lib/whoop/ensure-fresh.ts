import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { syncState } from "@/db/schema";
import { loadConnection } from "@/lib/whoop/connection";
import { syncRecent } from "@/lib/whoop/sync";
import { WhoopReconnectRequired } from "@/lib/whoop/tokens";

export type { FreshResult } from "@/lib/wearable/types";
import type { FreshResult } from "@/lib/wearable/types";

/** A sync older than this many minutes is pulled again when the app opens. */
export const SYNC_MAX_AGE_MIN = 30;

/** Whether a sync last finished at `lastSyncedAt` (null: never) is due again. */
export function syncDue(lastSyncedAt: Date | null, now: Date = new Date(), maxAgeMin = SYNC_MAX_AGE_MIN): boolean {
  return lastSyncedAt === null || now.getTime() - lastSyncedAt.getTime() > maxAgeMin * 60_000;
}

/**
 * Sync-on-open. With no sync_state row (first time after a connect) it backfills
 * 7 days; otherwise it pulls 2 days when the last sync is older than maxAgeMin.
 */
export async function ensureFresh(
  db: Db,
  maxAgeMin = SYNC_MAX_AGE_MIN,
  now: () => Date = () => new Date(),
): Promise<FreshResult> {
  const conn = await loadConnection(db);
  if (!conn || conn.status === "needs_reconnect") return "disconnected";

  const [row] = await db.select().from(syncState).where(eq(syncState.key, "whoop"));
  let days: number;
  if (!row) days = 7;
  else if (syncDue(row.lastSyncedAt, now(), maxAgeMin)) days = 2;
  else return "fresh";

  try {
    await syncRecent(db, days);
  } catch (err) {
    if (err instanceof WhoopReconnectRequired) return "disconnected";
    throw err;
  }
  return "synced";
}
