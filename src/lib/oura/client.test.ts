import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import { ouraConnection } from "@/db/schema";
import { resetEnvCache } from "@/lib/env";
import { OuraRateLimited, ouraListAll } from "./client";
import { loadOuraConnection, saveOuraConnection } from "./connection";
import { OuraReconnectRequired, resetOuraTokenStateForTests } from "./tokens";
import { OURA_TEST_ENV } from "./test-env";

let db: Db;
const originalEnv = process.env;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  process.env = { ...originalEnv, ...OURA_TEST_ENV };
  resetEnvCache();
  resetOuraTokenStateForTests();
  await db.delete(ouraConnection);
  await saveOuraConnection(db, { accessToken: "AT1", refreshToken: "RT1", expiresAt: new Date(Date.now() + 10 * 86_400_000), scope: "s" }, null);
});
afterEach(() => {
  process.env = originalEnv;
  resetEnvCache();
  vi.unstubAllGlobals();
});

describe("ouraListAll", () => {
  it("follows next_token and concatenates data", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: [{ id: "a" }], next_token: "N2" }))
      .mockResolvedValueOnce(json({ data: [{ id: "b" }], next_token: null }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await ouraListAll(db, "daily_readiness", "2026-12-01", "2026-12-17")).toEqual([{ id: "a" }, { id: "b" }]);
    const first = new URL(fetchMock.mock.calls[0][0] as string);
    expect(first.pathname).toBe("/v2/usercollection/daily_readiness");
    expect(first.searchParams.get("start_date")).toBe("2026-12-01");
    expect(first.searchParams.get("end_date")).toBe("2026-12-17");
    expect(new URL(fetchMock.mock.calls[1][0] as string).searchParams.get("next_token")).toBe("N2");
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ Authorization: "Bearer AT1" });
  });

  it("refreshes once on 401 and retries", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 401 }))
      .mockResolvedValueOnce(json({ access_token: "AT2", refresh_token: "RT2", expires_in: 2591999, scope: "s" }))
      .mockResolvedValueOnce(json({ data: [], next_token: null }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await ouraListAll(db, "sleep", "2026-12-01", "2026-12-02")).toEqual([]);
    expect(fetchMock.mock.calls[2][1].headers).toEqual({ Authorization: "Bearer AT2" });
  });

  it("a second 401 marks needs_reconnect", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 401 }))
      .mockResolvedValueOnce(json({ access_token: "AT2", refresh_token: "RT2", expires_in: 2591999, scope: "s" }))
      .mockResolvedValueOnce(new Response("", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(ouraListAll(db, "sleep", "2026-12-01", "2026-12-02")).rejects.toBeInstanceOf(OuraReconnectRequired);
    expect((await loadOuraConnection(db))?.status).toBe("needs_reconnect");
  });

  it("a 429 throws OuraRateLimited without waiting", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 429 })));
    await expect(ouraListAll(db, "sleep", "2026-12-01", "2026-12-02")).rejects.toBeInstanceOf(OuraRateLimited);
  });
});
