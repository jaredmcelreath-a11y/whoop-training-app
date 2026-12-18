import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import { ouraConnection, syncState } from "@/db/schema";
import { resetEnvCache } from "@/lib/env";
import { OURA_TEST_ENV } from "./test-env";

vi.mock("./sync", async (orig) => ({ ...(await orig<typeof import("./sync")>()), syncOuraRecent: vi.fn() }));

import { saveOuraConnection, setOuraConnectionStatus } from "./connection";
import { ensureOuraFresh } from "./ensure-fresh";
import { syncOuraRecent } from "./sync";
import { OuraReconnectRequired } from "./tokens";

const TZ = "America/Chicago";
let db: Db;
const originalEnv = process.env;
const connect = () =>
  saveOuraConnection(db, { accessToken: "AT", refreshToken: "RT", expiresAt: new Date(Date.now() + 9e8), scope: "s" }, null);

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(() => {
  process.env = { ...originalEnv, ...OURA_TEST_ENV };
  resetEnvCache();
});
afterEach(async () => {
  await db.delete(ouraConnection);
  await db.delete(syncState);
  vi.mocked(syncOuraRecent).mockReset();
  process.env = originalEnv;
  resetEnvCache();
});

describe("ensureOuraFresh", () => {
  const now = new Date("2026-12-18T15:00:00Z");

  it("is disconnected with no connection or one that needs reconnecting", async () => {
    expect(await ensureOuraFresh(db, TZ, 30, () => now)).toBe("disconnected");
    await connect();
    await setOuraConnectionStatus(db, "needs_reconnect");
    expect(await ensureOuraFresh(db, TZ, 30, () => now)).toBe("disconnected");
  });

  it("syncs the first time, is fresh within 30 minutes, syncs again after", async () => {
    await connect();
    expect(await ensureOuraFresh(db, TZ, 30, () => now)).toBe("synced");
    await db.insert(syncState).values({ key: "oura", lastSyncedAt: now });
    expect(await ensureOuraFresh(db, TZ, 30, () => new Date(now.getTime() + 10 * 60_000))).toBe("fresh");
    expect(await ensureOuraFresh(db, TZ, 30, () => new Date(now.getTime() + 31 * 60_000))).toBe("synced");
    expect(syncOuraRecent).toHaveBeenCalledTimes(2);
  });

  it("a reconnect error during sync reads as disconnected", async () => {
    await connect();
    vi.mocked(syncOuraRecent).mockRejectedValueOnce(new OuraReconnectRequired());
    expect(await ensureOuraFresh(db, TZ, 30, () => now)).toBe("disconnected");
  });
});
