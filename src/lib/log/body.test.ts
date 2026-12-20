import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import { metricReadings, weightEntries } from "@/db/schema";
import { getWeightTrend, latestReadings, upsertReading, upsertWeight } from "./body";

const TZ = "America/Chicago";
const DAY = 24 * 60 * 60_000;

let db: Db;

beforeAll(async () => {
  db = await createTestDb();
});
afterEach(async () => {
  await db.delete(weightEntries);
  await db.delete(metricReadings);
});

describe("upsertWeight", () => {
  it("keeps one row per Chicago day, holding the latest weigh-in", async () => {
    await upsertWeight(db, new Date("2026-10-20T08:00:00-05:00"), TZ, 166.4);
    await upsertWeight(db, new Date("2026-10-20T21:00:00-05:00"), TZ, 165.2);
    const rows = await db.select().from(weightEntries);
    expect(rows).toHaveLength(1);
    expect(rows[0].localDate).toBe("2026-10-20");
    expect(rows[0].weightLb).toBe(165.2);
  });

  it("files an 11:30 pm Chicago entry under that Chicago date, not the next UTC day", async () => {
    await upsertWeight(db, new Date("2026-10-20T23:30:00-05:00"), TZ, 165);
    const rows = await db.select().from(weightEntries);
    expect(rows.map((r) => r.localDate)).toEqual(["2026-10-20"]);
  });
});

describe("getWeightTrend", () => {
  it("averages the last 7 local days and the 7 days before that", async () => {
    const now = new Date("2026-10-20T12:00:00-05:00");
    // Day -k weighs 160 + k, for k = 0..9.
    for (let k = 0; k <= 9; k++) {
      await upsertWeight(db, new Date(now.getTime() - k * DAY), TZ, 160 + k);
    }
    const t = await getWeightTrend(db, now, TZ);
    expect(t.latest).toEqual({ date: "2026-10-20", lb: 160, loggedAt: expect.any(Date) });
    expect(t.avg7).toBe(163); // 160..166
    expect(t.avg7Prev).toBe(168); // 167..169
  });

  it("rounds averages to one decimal and reports an old latest entry", async () => {
    const now = new Date("2026-10-20T12:00:00-05:00");
    await upsertWeight(db, new Date(now.getTime() - 20 * DAY), TZ, 170);
    let t = await getWeightTrend(db, now, TZ);
    expect(t).toEqual({ latest: { date: "2026-09-30", lb: 170, loggedAt: expect.any(Date) }, avg7: null, avg7Prev: null });

    await upsertWeight(db, new Date(now.getTime() - 1 * DAY), TZ, 165);
    await upsertWeight(db, new Date(now.getTime() - 2 * DAY), TZ, 165.1);
    await upsertWeight(db, new Date(now.getTime() - 3 * DAY), TZ, 165.1);
    t = await getWeightTrend(db, now, TZ);
    expect(t.avg7).toBe(165.1); // 165.0667
  });

  it("returns nulls with no entries", async () => {
    const t = await getWeightTrend(db, new Date("2026-10-20T12:00:00-05:00"), TZ);
    expect(t).toEqual({ latest: null, avg7: null, avg7Prev: null });
  });
});

describe("upsertReading", () => {
  it("dates each reading the day it was entered, one metric at a time", async () => {
    await upsertReading(db, "2026-12-07", { whoopAge: 21.9 });
    await upsertReading(db, "2026-12-16", { vo2max: 57 });
    await upsertReading(db, "2026-12-20", { whoopAge: 21.6 });
    const rows = await db.select().from(metricReadings).orderBy(metricReadings.localDate);
    expect(rows.map((r) => [r.localDate, r.vo2max, r.whoopAge])).toEqual([
      ["2026-12-07", null, 21.9],
      ["2026-12-16", 57, null],
      ["2026-12-20", null, 21.6],
    ]);
  });

  it("a second metric on the same day keeps the first", async () => {
    await upsertReading(db, "2026-12-20", { vo2max: 57 });
    await upsertReading(db, "2026-12-20", { whoopAge: 21.6 });
    await upsertReading(db, "2026-12-20", { whoopAge: 21.5 });
    const [row] = await db.select().from(metricReadings);
    expect([row.vo2max, row.whoopAge]).toEqual([57, 21.5]);
  });
});

describe("latestReadings", () => {
  it("gives each metric's latest value and its date, up to today", async () => {
    expect(await latestReadings(db, "2026-12-20")).toEqual({ vo2max: null, whoopAge: null });
    await upsertReading(db, "2026-12-07", { vo2max: 56, whoopAge: 21.9 });
    await upsertReading(db, "2026-12-20", { whoopAge: 21.6 });
    await upsertReading(db, "2026-12-27", { whoopAge: 21.0 });
    expect(await latestReadings(db, "2026-12-20")).toEqual({
      vo2max: { value: 56, date: "2026-12-07" },
      whoopAge: { value: 21.6, date: "2026-12-20" },
    });
  });
});
