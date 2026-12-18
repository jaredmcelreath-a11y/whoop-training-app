import type { Db } from "@/db/client";
import { setOuraConnectionStatus } from "./connection";
import { OURA_API_BASE } from "./oauth";
import { OuraReconnectRequired, getValidOuraToken, refreshOuraAfterUnauthorized } from "./tokens";

const FETCH_TIMEOUT_MS = 15_000;

export class OuraRateLimited extends Error {
  constructor(message = "Oura rate limit (429)") {
    super(message);
    this.name = "OuraRateLimited";
  }
}

/** GET an Oura API path (under /v2). One refresh on 401; a 429 throws at once. */
export async function ouraGet<T>(db: Db, path: string, query?: Record<string, string>): Promise<T> {
  const u = new URL(OURA_API_BASE + path);
  for (const [k, v] of Object.entries(query ?? {})) u.searchParams.set(k, v);
  let token = await getValidOuraToken(db);
  let refreshed = false;
  for (;;) {
    const res = await fetch(u.toString(), {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.status === 401) {
      if (refreshed) {
        await setOuraConnectionStatus(db, "needs_reconnect");
        throw new OuraReconnectRequired();
      }
      refreshed = true;
      token = await refreshOuraAfterUnauthorized(db, token);
      continue;
    }
    if (res.status === 429) throw new OuraRateLimited();
    if (!res.ok) throw new Error(`Oura GET ${u.pathname} failed: ${res.status}`);
    return (await res.json()) as T;
  }
}

/** Every page of a /usercollection/<collection> endpoint for [startDay, endDay]. */
export async function ouraListAll<T>(db: Db, collection: string, startDay: string, endDay: string): Promise<T[]> {
  const out: T[] = [];
  let nextToken: string | null = null;
  do {
    const query: Record<string, string> = { start_date: startDay, end_date: endDay };
    if (nextToken) query.next_token = nextToken;
    const page: { data?: T[]; next_token?: string | null } = await ouraGet(db, `/usercollection/${collection}`, query);
    out.push(...(page.data ?? []));
    nextToken = page.next_token ?? null;
  } while (nextToken);
  return out;
}
