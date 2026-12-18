import type { Db } from "@/db/client";
import { ouraEnv } from "@/lib/env";
import { loadOuraConnection, markOuraNeedsReconnectIf, saveOuraConnection } from "./connection";
import { OURA_TOKEN_URL, parseOuraTokenResponse } from "./oauth";

/** Oura access tokens last about 30 days; refresh when less than a day is left. */
const REFRESH_MARGIN_MS = 86_400_000;

export class OuraReconnectRequired extends Error {
  constructor(message = "Oura needs to be reconnected") {
    super(message);
    this.name = "OuraReconnectRequired";
  }
}

type Connection = NonNullable<Awaited<ReturnType<typeof loadOuraConnection>>>;

/** Single-flight: Oura refresh tokens are single-use, so two refreshes at once would lock us out. */
let refreshing: Promise<string> | null = null;

export function resetOuraTokenStateForTests(): void {
  refreshing = null;
}

const isFresh = (c: Connection) => c.expiresAt.getTime() - Date.now() >= REFRESH_MARGIN_MS;

async function loadUsable(db: Db): Promise<Connection> {
  const conn = await loadOuraConnection(db);
  if (!conn) throw new OuraReconnectRequired("Oura is not connected");
  if (conn.status === "needs_reconnect") throw new OuraReconnectRequired();
  return conn;
}

function startRefresh(db: Db, conn: Connection): Promise<string> {
  if (!refreshing) {
    refreshing = doRefresh(db, conn).finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

async function doRefresh(db: Db, conn: Connection): Promise<string> {
  const env = ouraEnv();
  const res = await fetch(OURA_TOKEN_URL, {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: conn.refreshToken,
      client_id: env.OURA_CLIENT_ID,
      client_secret: env.OURA_CLIENT_SECRET,
    }).toString(),
  });

  if (res.ok) {
    // Store the new refresh token before using the access token: the old one is now spent.
    const t = parseOuraTokenResponse(await res.json(), conn);
    try {
      await saveOuraConnection(db, t, null);
    } catch (err) {
      // Losing this save loses the only valid refresh token; one retry covers a transient DB error.
      console.error("Saving the refreshed Oura token failed; retrying once", err);
      await saveOuraConnection(db, t, null);
    }
    return t.accessToken;
  }

  // Another instance may have refreshed first; use its token if it is fresh.
  const tookOver = async () => {
    const latest = await loadOuraConnection(db);
    return latest && latest.status === "connected" && latest.version !== conn.version && isFresh(latest)
      ? latest.accessToken
      : null;
  };
  const theirs = await tookOver();
  if (theirs) return theirs;
  if (res.status === 400 || res.status === 401) {
    // Conditional, so a save another instance makes after our read above is kept.
    if (!(await markOuraNeedsReconnectIf(db, conn.version))) {
      const late = await tookOver();
      if (late) return late;
    }
    throw new OuraReconnectRequired();
  }
  throw new Error(`Oura token refresh failed: ${res.status}`);
}

/** A usable access token, refreshed (single-flight) when less than a day is left. */
export async function getValidOuraToken(db: Db): Promise<string> {
  if (refreshing) return refreshing;
  const conn = await loadUsable(db);
  if (isFresh(conn)) return conn.accessToken;
  return startRefresh(db, conn);
}

/** After the API rejected `stale` with 401: refresh unless someone already did. */
export async function refreshOuraAfterUnauthorized(db: Db, stale: string): Promise<string> {
  if (refreshing) return refreshing;
  const conn = await loadUsable(db);
  if (conn.accessToken !== stale && isFresh(conn)) return conn.accessToken;
  return startRefresh(db, conn);
}
