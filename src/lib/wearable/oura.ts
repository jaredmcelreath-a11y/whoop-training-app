import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { ouraConnection, syncState } from "@/db/schema";
import { getEnv } from "@/lib/env";
import { OuraRateLimited } from "@/lib/oura/client";
import { loadOuraConnection } from "@/lib/oura/connection";
import { ensureOuraFresh } from "@/lib/oura/ensure-fresh";
import { OURA_SYNC_KEY, syncOuraRecent } from "@/lib/oura/sync";
import { OuraReconnectRequired } from "@/lib/oura/tokens";
import type { Wearable } from "./types";

/** Oura behind the Wearable interface. Days are owner-local (OWNER_TZ). */
export const ouraWearable: Wearable = {
  id: "oura",
  label: "Oura",
  recoveryLabel: "Readiness",
  hasStrain: false,
  hasActivity: true,
  syncKey: OURA_SYNC_KEY,
  connectPath: "/api/oura/connect",

  async connectionStatus(db) {
    const conn = await loadOuraConnection(db);
    return conn ? conn.status : "none";
  },

  ensureFresh: (db: Db) => ensureOuraFresh(db, getEnv().OWNER_TZ),

  async cronSync(db) {
    const conn = await loadOuraConnection(db);
    if (!conn || conn.status === "needs_reconnect") return { skipped: "disconnected" };
    try {
      return await syncOuraRecent(db, getEnv().OWNER_TZ);
    } catch (err) {
      if (err instanceof OuraReconnectRequired) return { skipped: "disconnected" };
      if (err instanceof OuraRateLimited) return { skipped: "rate_limited" };
      throw err;
    }
  },

  /** Deletes the local connection and sync marker (no revoke call); stored data stays. */
  async disconnect(db) {
    await db.delete(syncState).where(eq(syncState.key, OURA_SYNC_KEY));
    await db.delete(ouraConnection).where(eq(ouraConnection.id, 1));
  },
};
