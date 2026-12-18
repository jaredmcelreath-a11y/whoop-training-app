import { ouraEnv } from "@/lib/env";
import type { OuraTokenSet } from "./connection";

export const OURA_AUTH_URL = "https://cloud.ouraring.com/oauth/authorize";
export const OURA_TOKEN_URL = "https://api.ouraring.com/oauth/token";
export const OURA_API_BASE = "https://api.ouraring.com/v2";
/** Daily summaries, heart rate, workouts and personal info (height, weight). */
export const OURA_SCOPES = "daily heartrate workout personal";

export function buildOuraAuthorizeUrl(state: string): string {
  const env = ouraEnv();
  const u = new URL(OURA_AUTH_URL);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", env.OURA_CLIENT_ID);
  u.searchParams.set("redirect_uri", env.OURA_REDIRECT_URI);
  u.searchParams.set("scope", OURA_SCOPES);
  u.searchParams.set("state", state);
  return u.toString();
}

/** Maps an Oura token response; throws on a missing token or lifetime. */
export function parseOuraTokenResponse(j: unknown, fallback?: Partial<OuraTokenSet>): OuraTokenSet {
  const t = j as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; scope?: unknown };
  if (typeof t.access_token !== "string" || typeof t.expires_in !== "number") {
    throw new Error("Unexpected Oura token response");
  }
  const refreshToken = typeof t.refresh_token === "string" ? t.refresh_token : fallback?.refreshToken;
  if (!refreshToken) throw new Error("Oura token response has no refresh token");
  return {
    accessToken: t.access_token,
    refreshToken,
    expiresAt: new Date(Date.now() + t.expires_in * 1000),
    scope: typeof t.scope === "string" ? t.scope : (fallback?.scope ?? ""),
  };
}

export async function exchangeOuraCode(code: string): Promise<OuraTokenSet> {
  const env = ouraEnv();
  const res = await fetch(OURA_TOKEN_URL, {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: env.OURA_CLIENT_ID,
      client_secret: env.OURA_CLIENT_SECRET,
      redirect_uri: env.OURA_REDIRECT_URI,
    }).toString(),
  });
  if (!res.ok) throw new Error(`Oura token exchange failed: ${res.status}`);
  return parseOuraTokenResponse(await res.json());
}
