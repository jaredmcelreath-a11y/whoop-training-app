import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { ouraConnection } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";

export type OuraTokenSet = { accessToken: string; refreshToken: string; expiresAt: Date; scope: string };

/** Upsert the single connection row (id = 1). */
export async function saveOuraConnection(db: Db, t: OuraTokenSet, ouraUserId: string | null): Promise<void> {
  const values = {
    ouraUserId,
    accessTokenEnc: encrypt(t.accessToken),
    refreshTokenEnc: encrypt(t.refreshToken),
    expiresAt: t.expiresAt,
    scope: t.scope,
    status: "connected" as const,
    updatedAt: new Date(),
  };
  await db
    .insert(ouraConnection)
    .values({ id: 1, ...values })
    .onConflictDoUpdate({ target: ouraConnection.id, set: values });
}

export async function loadOuraConnection(
  db: Db,
): Promise<(OuraTokenSet & { status: "connected" | "needs_reconnect"; version: string }) | null> {
  const [row] = await db.select().from(ouraConnection).where(eq(ouraConnection.id, 1));
  if (!row) return null;
  return {
    accessToken: decrypt(row.accessTokenEnc),
    refreshToken: decrypt(row.refreshTokenEnc),
    expiresAt: row.expiresAt,
    scope: row.scope,
    status: row.status,
    // The stored ciphertext changes on every save (random IV), so it identifies this token set.
    version: row.refreshTokenEnc,
  };
}

/**
 * Marks the connection needs_reconnect only if it still holds the token set `version` came from,
 * so a refresh another instance saved meanwhile is never overwritten. Returns whether it marked.
 */
export async function markOuraNeedsReconnectIf(db: Db, version: string): Promise<boolean> {
  const rows = await db
    .update(ouraConnection)
    .set({ status: "needs_reconnect", updatedAt: new Date() })
    .where(and(eq(ouraConnection.id, 1), eq(ouraConnection.refreshTokenEnc, version)))
    .returning({ id: ouraConnection.id });
  return rows.length > 0;
}

export async function setOuraConnectionStatus(db: Db, status: "connected" | "needs_reconnect"): Promise<void> {
  await db.update(ouraConnection).set({ status, updatedAt: new Date() }).where(eq(ouraConnection.id, 1));
}
