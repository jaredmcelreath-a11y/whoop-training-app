import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import { ouraConnection } from "@/db/schema";
import { resetEnvCache } from "@/lib/env";
import { loadOuraConnection, saveOuraConnection, setOuraConnectionStatus } from "./connection";
import { OURA_TEST_ENV } from "./test-env";

let db: Db;
const originalEnv = process.env;
const tokens = (a: string, r: string) => ({
  accessToken: a,
  refreshToken: r,
  expiresAt: new Date("2027-01-15T00:00:00Z"),
  scope: "extapi:daily extapi:workout",
});

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(() => {
  process.env = { ...originalEnv, ...OURA_TEST_ENV };
  resetEnvCache();
});
afterEach(async () => {
  await db.delete(ouraConnection);
  process.env = originalEnv;
  resetEnvCache();
});

describe("Oura connection", () => {
  it("round-trips tokens, stored encrypted", async () => {
    expect(await loadOuraConnection(db)).toBeNull();
    await saveOuraConnection(db, tokens("AT1", "RT1"), "u1");
    expect(await loadOuraConnection(db)).toEqual({ ...tokens("AT1", "RT1"), status: "connected", version: expect.any(String) });
    const [raw] = await db.select().from(ouraConnection);
    expect(raw.accessTokenEnc).not.toBe("AT1");
    expect(raw.refreshTokenEnc).not.toBe("RT1");
    expect(raw.ouraUserId).toBe("u1");
  });

  it("keeps one row and updates it on a second save", async () => {
    await saveOuraConnection(db, tokens("AT1", "RT1"), null);
    await saveOuraConnection(db, tokens("AT2", "RT2"), null);
    expect((await db.select().from(ouraConnection)).length).toBe(1);
    expect((await loadOuraConnection(db))?.refreshToken).toBe("RT2");
  });

  it("records needs_reconnect", async () => {
    await saveOuraConnection(db, tokens("AT1", "RT1"), null);
    await setOuraConnectionStatus(db, "needs_reconnect");
    expect((await loadOuraConnection(db))?.status).toBe("needs_reconnect");
  });
});
