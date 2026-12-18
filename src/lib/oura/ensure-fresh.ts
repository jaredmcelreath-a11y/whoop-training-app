import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { syncState } from "@/db/schema";
import type { FreshResult } from "@/lib/wearable/types";
import { SYNC_MAX_AGE_MIN, syncDue } from "@/lib/whoop/ensure-fresh";
import { loadOuraConnection } from "./connection";
import { OURA_SYNC_KEY, syncOuraRecent } from "./sync";
import { OuraReconnectRequired } from "./tokens";

/** Sync-on-open for Oura: same contract as WHOOP's ensureFresh. */
export async function ensureOuraFresh(
  db: Db,
  tz: string,
  maxAgeMin = SYNC_MAX_AGE_MIN,
  now: () => Date = () => new Date(),
): Promise<FreshResult> {
  const conn = await loadOuraConnection(db);
  if (!conn || conn.status === "needs_reconnect") return "disconnected";
  const [row] = await db.select().from(syncState).where(eq(syncState.key, OURA_SYNC_KEY));
  if (row && !syncDue(row.lastSyncedAt, now(), maxAgeMin)) return "fresh";
  try {
    await syncOuraRecent(db, tz, now);
  } catch (err) {
    if (err instanceof OuraReconnectRequired) return "disconnected";
    throw err;
  }
  return "synced";
}
