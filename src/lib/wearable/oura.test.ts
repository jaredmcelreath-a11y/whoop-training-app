import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import { ouraConnection, syncState } from "@/db/schema";
import { resetEnvCache } from "@/lib/env";
import { OURA_TEST_ENV } from "@/lib/oura/test-env";

vi.mock("@/lib/oura/sync", async (orig) => ({ ...(await orig<typeof import("@/lib/oura/sync")>()), syncOuraRecent: vi.fn() }));

import { saveOuraConnection, setOuraConnectionStatus } from "@/lib/oura/connection";
import { OuraRateLimited } from "@/lib/oura/client";
import { syncOuraRecent } from "@/lib/oura/sync";
import { OuraReconnectRequired } from "@/lib/oura/tokens";
import { ouraWearable } from "./oura";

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

describe("ouraWearable", () => {
  it("reports none, connected and needs_reconnect", async () => {
    expect(await ouraWearable.connectionStatus(db)).toBe("none");
    await connect();
    expect(await ouraWearable.connectionStatus(db)).toBe("connected");
    await setOuraConnectionStatus(db, "needs_reconnect");
    expect(await ouraWearable.connectionStatus(db)).toBe("needs_reconnect");
  });

  it("cronSync skips, syncs and maps errors", async () => {
    expect(await ouraWearable.cronSync(db)).toEqual({ skipped: "disconnected" });
    await connect();
    vi.mocked(syncOuraRecent).mockResolvedValueOnce({ days: 3, recoveries: 3, sleeps: 3, workouts: 1 });
    expect(await ouraWearable.cronSync(db)).toEqual({ days: 3, recoveries: 3, sleeps: 3, workouts: 1 });
    expect(vi.mocked(syncOuraRecent).mock.calls[0][1]).toBe("America/Chicago");
    vi.mocked(syncOuraRecent).mockRejectedValueOnce(new OuraReconnectRequired());
    expect(await ouraWearable.cronSync(db)).toEqual({ skipped: "disconnected" });
    vi.mocked(syncOuraRecent).mockRejectedValueOnce(new OuraRateLimited());
    expect(await ouraWearable.cronSync(db)).toEqual({ skipped: "rate_limited" });
  });

  it("disconnect removes the connection and the sync marker", async () => {
    await connect();
    await db.insert(syncState).values({ key: "oura", lastSyncedAt: new Date() });
    await ouraWearable.disconnect(db);
    expect(await ouraWearable.connectionStatus(db)).toBe("none");
    expect(await db.select().from(syncState)).toEqual([]);
  });
});
