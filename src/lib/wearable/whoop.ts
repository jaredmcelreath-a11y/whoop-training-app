import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { whoopConnection } from "@/db/schema";
import { WhoopRateLimited } from "@/lib/whoop/client";
import { loadConnection } from "@/lib/whoop/connection";
import { disconnectWhoop } from "@/lib/whoop/disconnect";
import { ensureFresh } from "@/lib/whoop/ensure-fresh";
import { syncRecent } from "@/lib/whoop/sync";
import { WhoopReconnectRequired } from "@/lib/whoop/tokens";
import type { Wearable } from "./types";

/** WHOOP behind the Wearable interface: a thin wrapper over src/lib/whoop, unchanged. */
export const whoopWearable: Wearable = {
  id: "whoop",
  label: "WHOOP",
  recoveryLabel: "Recovery",
  hasStrain: true,
  hasActivity: false,
  syncKey: "whoop",
  connectPath: "/api/whoop/connect",

  async connectionStatus(db) {
    const [row] = await db
      .select({ status: whoopConnection.status })
      .from(whoopConnection)
      .where(eq(whoopConnection.id, 1));
    return row ? row.status : "none";
  },

  ensureFresh: (db: Db) => ensureFresh(db),

  async cronSync(db) {
    const conn = await loadConnection(db);
    if (!conn || conn.status === "needs_reconnect") return { skipped: "disconnected" };
    try {
      return await syncRecent(db, 7);
    } catch (err) {
      if (err instanceof WhoopReconnectRequired) return { skipped: "disconnected" };
      if (err instanceof WhoopRateLimited) return { skipped: "rate_limited" };
      throw err;
    }
  },

  disconnect: (db: Db) => disconnectWhoop(db),
};
