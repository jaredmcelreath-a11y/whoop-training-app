import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import { cycles, recoveries, sleeps, syncState, whoopRaw, workouts } from "@/db/schema";
import { resetEnvCache } from "@/lib/env";
import { OURA_TEST_ENV } from "./test-env";

vi.mock("./client", async (orig) => ({ ...(await orig<typeof import("./client")>()), ouraListAll: vi.fn(), ouraGet: vi.fn() }));

import { ouraGet, ouraListAll } from "./client";
import { OURA_BACKFILL_DAYS, OURA_SYNC_KEY, syncOuraDays, syncOuraRecent } from "./sync";

const TZ = "America/Chicago";
let db: Db;
const originalEnv = process.env;

// Made-up data for two days.
const data: Record<string, unknown[]> = {
  daily_readiness: [
    { id: "r16", day: "2026-12-16", score: 70 },
    { id: "r17", day: "2026-12-17", score: 74 },
  ],
  daily_sleep: [{ id: "ds17", day: "2026-12-17", score: 81 }],
  sleep: [
    {
      id: "s17", day: "2026-12-17", type: "long_sleep",
      bedtime_start: "2026-12-16T22:40:00-06:00", bedtime_end: "2026-12-17T06:40:00-06:00",
      total_sleep_duration: 25200, light_sleep_duration: 12600, deep_sleep_duration: 5400, rem_sleep_duration: 7200,
      awake_time: 3600, efficiency: 88, average_breath: 14.5, average_hrv: 61, lowest_heart_rate: 52,
    },
  ],
  daily_activity: [
    { id: "a16", day: "2026-12-16", total_calories: 2000 },
    { id: "a17", day: "2026-12-17", total_calories: 2100 },
  ],
  workout: [
    {
      id: "w17", activity: "walking", calories: 180, day: "2026-12-17", distance: 2400,
      start_datetime: "2026-12-17T17:00:00-06:00", end_datetime: "2026-12-17T17:35:00-06:00",
      intensity: "moderate", label: null, source: "autodetected",
    },
  ],
};

function serve(over: Partial<Record<string, unknown[]>> = {}) {
  vi.mocked(ouraListAll).mockImplementation(async (_db, collection) => (over[collection] ?? data[collection] ?? []) as never);
  vi.mocked(ouraGet).mockResolvedValue({ age: 30, weight: 60, height: 1.65, biological_sex: "female" } as never);
}

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(() => {
  process.env = { ...originalEnv, ...OURA_TEST_ENV };
  resetEnvCache();
});
afterEach(async () => {
  for (const t of [recoveries, sleeps, cycles, workouts, whoopRaw, syncState]) await db.delete(t);
  vi.mocked(ouraListAll).mockReset();
  vi.mocked(ouraGet).mockReset();
  process.env = originalEnv;
  resetEnvCache();
});

const NOW = new Date("2026-12-18T15:00:00Z"); // Dec 18, 9 AM in Chicago

describe("syncOuraDays", () => {
  it("stores two days of data, and a re-run leaves the same rows", async () => {
    serve();
    const counts = await syncOuraDays(db, "2026-12-16", "2026-12-18", TZ, NOW);
    expect(counts).toEqual({ days: 2, recoveries: 2, sleeps: 1, workouts: 1 });
    await syncOuraDays(db, "2026-12-16", "2026-12-18", TZ, NOW);
    expect((await db.select().from(cycles)).map((c) => c.id).sort()).toEqual([20261216, 20261217]);
    expect((await db.select().from(recoveries)).length).toBe(2);
    expect((await db.select().from(sleeps)).length).toBe(1);
    expect((await db.select().from(workouts)).length).toBe(1);
    const [c17] = await db.select().from(cycles).where(eq(cycles.id, 20261217));
    expect(c17.kcal).toBe(2100);
  });

  it("replaces a placeholder recovery once the night's sleep arrives", async () => {
    serve({ sleep: [] });
    await syncOuraDays(db, "2026-12-17", "2026-12-18", TZ, NOW);
    let rows = await db.select().from(recoveries).where(eq(recoveries.cycleId, 20261217));
    expect(rows.map((r) => r.sleepId)).toEqual(["oura-none-2026-12-17"]);
    serve();
    await syncOuraDays(db, "2026-12-17", "2026-12-18", TZ, NOW);
    rows = await db.select().from(recoveries).where(eq(recoveries.cycleId, 20261217));
    expect(rows.map((r) => [r.sleepId, r.hrvRmssdMs])).toEqual([["s17", 61]]);
  });

  it("stores height and weight where the calorie estimate reads them, and raw payloads", async () => {
    serve();
    await syncOuraDays(db, "2026-12-16", "2026-12-18", TZ, NOW);
    const [body] = await db
      .select()
      .from(whoopRaw)
      .where(and(eq(whoopRaw.resource, "body"), eq(whoopRaw.id, "current")));
    expect(body.payload).toEqual({ height_meter: 1.65, weight_kilogram: 60 });
    const raw = await db.select({ r: whoopRaw.resource }).from(whoopRaw);
    expect(new Set(raw.map((x) => x.r))).toEqual(
      new Set(["body", "oura_readiness", "oura_daily_sleep", "oura_sleep", "oura_activity", "oura_workout"]),
    );
  });
});

describe("syncOuraDays with a scope missing", () => {
  it("still stores readiness and sleep when workouts and personal info are refused", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(ouraListAll).mockImplementation(async (_db, collection) => {
      if (collection === "workout") throw new Error("Oura GET /v2/usercollection/workout failed: 403");
      return (data[collection] ?? []) as never;
    });
    vi.mocked(ouraGet).mockRejectedValue(new Error("Oura GET /v2/usercollection/personal_info failed: 403"));
    const counts = await syncOuraDays(db, "2026-12-16", "2026-12-18", TZ, NOW);
    expect(counts).toEqual({ days: 2, recoveries: 2, sleeps: 1, workouts: 0 });
    const body = await db.select().from(whoopRaw).where(eq(whoopRaw.resource, "body"));
    expect(body).toEqual([]);
    err.mockRestore();
  });
});

describe("syncOuraRecent", () => {
  it("backfills 90 days first, then from two days before the last sync", async () => {
    serve();
    await syncOuraRecent(db, TZ, () => NOW);
    const first = vi.mocked(ouraListAll).mock.calls[0];
    expect(first.slice(2)).toEqual(["2026-09-19", "2026-12-19"]);
    expect(OURA_BACKFILL_DAYS).toBe(90);
    const [st] = await db.select().from(syncState).where(eq(syncState.key, OURA_SYNC_KEY));
    expect(st.lastSyncedAt).toEqual(NOW);

    vi.mocked(ouraListAll).mockClear();
    await syncOuraRecent(db, TZ, () => new Date("2026-12-20T15:00:00Z"));
    expect(vi.mocked(ouraListAll).mock.calls[0].slice(2)).toEqual(["2026-12-16", "2026-12-21"]);
  });
});
