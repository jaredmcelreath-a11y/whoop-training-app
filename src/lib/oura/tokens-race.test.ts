import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import { ouraConnection } from "@/db/schema";
import { resetEnvCache } from "@/lib/env";
import { OURA_TEST_ENV } from "./test-env";

const failOnce = { armed: false };
/** Runs once, right after the (skip+1)th loadOuraConnection call from now returns (to interleave another instance). */
const afterLoad: { fn: null | (() => Promise<void>); skip: number } = { fn: null, skip: 0 };
vi.mock("./connection", async (orig) => {
  const real = await orig<typeof import("./connection")>();
  return {
    ...real,
    loadOuraConnection: vi.fn(async (...args: Parameters<typeof real.loadOuraConnection>) => {
      const r = await real.loadOuraConnection(...args);
      if (afterLoad.fn) {
        if (afterLoad.skip > 0) afterLoad.skip--;
        else {
          const f = afterLoad.fn;
          afterLoad.fn = null;
          await f();
        }
      }
      return r;
    }),
    saveOuraConnection: vi.fn(async (...args: Parameters<typeof real.saveOuraConnection>) => {
      if (failOnce.armed) {
        failOnce.armed = false;
        throw new Error("transient DB error");
      }
      return real.saveOuraConnection(...args);
    }),
  };
});

import { loadOuraConnection, saveOuraConnection } from "./connection";
import { getValidOuraToken, resetOuraTokenStateForTests } from "./tokens";

const DAY = 86_400_000;
let db: Db;
const originalEnv = process.env;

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

describe("saving a refreshed token", () => {
  it("retries once so the new single-use refresh token isn't lost", async () => {
    await saveOuraConnection(db, { accessToken: "AT1", refreshToken: "RT1", expiresAt: new Date(Date.now() + DAY / 2), scope: "s" }, null);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ access_token: "AT2", refresh_token: "RT2", expires_in: 2591999, scope: "s" }), { status: 200 }),
      ),
    );
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    failOnce.armed = true;
    expect(await getValidOuraToken(db)).toBe("AT2");
    expect((await loadOuraConnection(db))?.refreshToken).toBe("RT2");
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("another instance saving between our failed refresh and our status write doesn't force a reconnect", async () => {
    await saveOuraConnection(db, { accessToken: "AT1", refreshToken: "RT1", expiresAt: new Date(Date.now() + DAY / 2), scope: "s" }, null);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("invalid_grant", { status: 400 })));
    // Instance A's save lands after this instance has re-read the (stale) row.
    // Load 1 is ours before refreshing; load 2 is the re-read after the 400 — A saves right after it.
    afterLoad.skip = 1;
    afterLoad.fn = () =>
      saveOuraConnection(db, { accessToken: "AT-A", refreshToken: "RT-A", expiresAt: new Date(Date.now() + 25 * DAY), scope: "s" }, null);
    expect(await getValidOuraToken(db)).toBe("AT-A");
    const stored = await loadOuraConnection(db);
    expect([stored?.status, stored?.refreshToken]).toEqual(["connected", "RT-A"]);
  });
});
