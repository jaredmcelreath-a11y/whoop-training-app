import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import { whoopConnection } from "@/db/schema";
import { resetEnvCache } from "@/lib/env";

vi.mock("@/lib/whoop/sync", () => ({ syncRecent: vi.fn() }));

import { syncRecent } from "@/lib/whoop/sync";
import { WhoopRateLimited } from "@/lib/whoop/client";
import { saveConnection, setConnectionStatus } from "@/lib/whoop/connection";
import { WhoopReconnectRequired } from "@/lib/whoop/tokens";
import { whoopWearable } from "./whoop";

let db: Db;
const ENV = {
  WHOOP_CLIENT_ID: "cid",
  WHOOP_CLIENT_SECRET: "csecret",
  WHOOP_REDIRECT_URI: "http://localhost:3000/auth/whoop/callback",
  APP_PASSWORD_HASH: "$2b$12$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  SESSION_SECRET: "x".repeat(32),
  TOKEN_ENC_KEY: Buffer.alloc(32, 7).toString("base64"),
  CRON_SECRET: "cron-secret",
  INGEST_TOKEN: "i".repeat(32),
};
const originalEnv = process.env;
const connect = () =>
  saveConnection(
    db,
    { accessToken: "AT", refreshToken: "RT", expiresAt: new Date(Date.now() + 3_600_000), scope: "offline" },
    1,
  );

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(() => {
  process.env = { ...originalEnv, ...ENV };
  delete process.env.DATABASE_URL;
  resetEnvCache();
});
afterEach(async () => {
  await db.delete(whoopConnection);
  vi.mocked(syncRecent).mockReset();
  process.env = originalEnv;
  resetEnvCache();
});

describe("whoopWearable", () => {
  it("reports none, connected and needs_reconnect from whoop_connection", async () => {
    expect(await whoopWearable.connectionStatus(db)).toBe("none");
    await connect();
    expect(await whoopWearable.connectionStatus(db)).toBe("connected");
    await setConnectionStatus(db, "needs_reconnect");
    expect(await whoopWearable.connectionStatus(db)).toBe("needs_reconnect");
  });

  it("cronSync skips when disconnected and returns sync counts when connected", async () => {
    expect(await whoopWearable.cronSync(db)).toEqual({ skipped: "disconnected" });
    await connect();
    vi.mocked(syncRecent).mockResolvedValueOnce({ cycles: 1, recoveries: 1, sleeps: 1, workouts: 0 });
    expect(await whoopWearable.cronSync(db)).toEqual({ cycles: 1, recoveries: 1, sleeps: 1, workouts: 0 });
    expect(syncRecent).toHaveBeenLastCalledWith(db, 7);
  });

  it("cronSync maps reconnect and rate limits to skipped", async () => {
    await connect();
    vi.mocked(syncRecent).mockRejectedValueOnce(new WhoopReconnectRequired());
    expect(await whoopWearable.cronSync(db)).toEqual({ skipped: "disconnected" });
    vi.mocked(syncRecent).mockRejectedValueOnce(new WhoopRateLimited());
    expect(await whoopWearable.cronSync(db)).toEqual({ skipped: "rate_limited" });
  });
});
