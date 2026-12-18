import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/lib/env";
import { OURA_TOKEN_URL, buildOuraAuthorizeUrl, exchangeOuraCode } from "./oauth";
import { OURA_TEST_ENV } from "./test-env";

const originalEnv = process.env;
beforeEach(() => {
  process.env = { ...originalEnv, ...OURA_TEST_ENV };
  resetEnvCache();
});
afterEach(() => {
  process.env = originalEnv;
  resetEnvCache();
  vi.unstubAllGlobals();
});

describe("Oura OAuth", () => {
  it("builds the authorize URL", () => {
    const u = new URL(buildOuraAuthorizeUrl("st8"));
    expect(u.origin + u.pathname).toBe("https://cloud.ouraring.com/oauth/authorize");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      response_type: "code",
      client_id: "ocid",
      redirect_uri: "http://localhost:3000/auth/oura/callback",
      scope: "daily heartrate workout personal",
      state: "st8",
    });
  });

  it("exchanges a code for a 30-day token set", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ access_token: "AT", refresh_token: "RT", expires_in: 2591999, scope: "extapi:daily", token_type: "bearer" }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const before = Date.now();
    const t = await exchangeOuraCode("C0DE");
    expect(fetchMock.mock.calls[0][0]).toBe(OURA_TOKEN_URL);
    const body = new URLSearchParams(fetchMock.mock.calls[0][1].body as string);
    expect(Object.fromEntries(body)).toEqual({
      grant_type: "authorization_code",
      code: "C0DE",
      client_id: "ocid",
      client_secret: "osecret",
      redirect_uri: "http://localhost:3000/auth/oura/callback",
    });
    expect([t.accessToken, t.refreshToken, t.scope]).toEqual(["AT", "RT", "extapi:daily"]);
    expect(t.expiresAt.getTime() - before).toBeGreaterThan(29 * 86_400_000);
  });

  it("rejects a failed exchange", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("nope", { status: 400 })));
    await expect(exchangeOuraCode("bad")).rejects.toThrow(/Oura token exchange failed: 400/);
  });
});
