import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import { ouraConnection } from "@/db/schema";
import { resetEnvCache } from "@/lib/env";
import { loadOuraConnection, saveOuraConnection } from "./connection";
import { OuraReconnectRequired, getValidOuraToken, resetOuraTokenStateForTests } from "./tokens";
import { OURA_TEST_ENV } from "./test-env";

const DAY = 86_400_000;
let db: Db;
const originalEnv = process.env;
const tokenResponse = (a: string, r: string) =>
  new Response(JSON.stringify({ access_token: a, refresh_token: r, expires_in: 2591999, scope: "extapi:daily" }), { status: 200 });
const seed = (expiresInMs: number) =>
  saveOuraConnection(db, { accessToken: "AT1", refreshToken: "RT1", expiresAt: new Date(Date.now() + expiresInMs), scope: "s" }, null);

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  process.env = { ...originalEnv, ...OURA_TEST_ENV };
  resetEnvCache();
  resetOuraTokenStateForTests();
  await db.delete(ouraConnection);
});
afterEach(() => {
  process.env = originalEnv;
  resetEnvCache();
  vi.unstubAllGlobals();
});

describe("getValidOuraToken", () => {
  it("returns a token with more than a day left without fetching", async () => {
    await seed(5 * DAY);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await getValidOuraToken(db)).toBe("AT1");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refreshes under a day left and stores the new single-use refresh token", async () => {
    await seed(DAY / 2);
    const fetchMock = vi.fn().mockResolvedValue(tokenResponse("AT2", "RT2"));
    vi.stubGlobal("fetch", fetchMock);
    expect(await getValidOuraToken(db)).toBe("AT2");
    const body = new URLSearchParams(fetchMock.mock.calls[0][1].body as string);
    expect(Object.fromEntries(body)).toEqual({
      grant_type: "refresh_token",
      refresh_token: "RT1",
      client_id: "ocid",
      client_secret: "osecret",
    });
    const stored = await loadOuraConnection(db);
    expect([stored?.accessToken, stored?.refreshToken]).toEqual(["AT2", "RT2"]);
  });

  it("makes one refresh request for concurrent callers", async () => {
    await seed(DAY / 2);
    const fetchMock = vi.fn().mockResolvedValue(tokenResponse("AT2", "RT2"));
    vi.stubGlobal("fetch", fetchMock);
    expect(await Promise.all([getValidOuraToken(db), getValidOuraToken(db)])).toEqual(["AT2", "AT2"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a refused refresh marks needs_reconnect, and later calls don't fetch", async () => {
    await seed(DAY / 2);
    const fetchMock = vi.fn().mockResolvedValue(new Response("invalid_grant", { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(getValidOuraToken(db)).rejects.toBeInstanceOf(OuraReconnectRequired);
    expect((await loadOuraConnection(db))?.status).toBe("needs_reconnect");
    await expect(getValidOuraToken(db)).rejects.toBeInstanceOf(OuraReconnectRequired);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("with no connection, asks to reconnect", async () => {
    await expect(getValidOuraToken(db)).rejects.toBeInstanceOf(OuraReconnectRequired);
  });

  it("a 400 because another instance already refreshed keeps the connection and uses its token", async () => {
    await seed(DAY / 2);
    // Instance A saves new tokens while this instance's refresh (with the now-spent token) fails.
    const fetchMock = vi.fn().mockImplementation(async () => {
      await saveOuraConnection(db, { accessToken: "AT-A", refreshToken: "RT-A", expiresAt: new Date(Date.now() + 25 * DAY), scope: "s" }, null);
      return new Response("invalid_grant", { status: 400 });
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await getValidOuraToken(db)).toBe("AT-A");
    const stored = await loadOuraConnection(db);
    expect([stored?.status, stored?.refreshToken]).toEqual(["connected", "RT-A"]);
  });
});
