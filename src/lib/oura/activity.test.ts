import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import { cycles, whoopRaw } from "@/db/schema";
import { getTodaySummary } from "@/lib/today";
import { ouraWearable } from "@/lib/wearable/oura";
import { whoopWearable } from "@/lib/wearable/whoop";
import { getOuraActivity } from "./activity";

const TZ = "America/Chicago";
let db: Db;

beforeAll(async () => {
  db = await createTestDb();
});
afterEach(async () => {
  await db.delete(whoopRaw);
  await db.delete(cycles);
});

// Made-up values throughout.
const seed = (id: string, day: string, over: Record<string, unknown> = {}, fetchedAt = new Date("2026-12-18T00:00:00Z")) =>
  db.insert(whoopRaw).values({
    resource: "oura_activity",
    id,
    payload: { id, day, score: 82, active_calories: 210, target_calories: 400, ...over },
    fetchedAt,
  });

describe("getOuraActivity", () => {
  it("reads that day's score, active calories and goal", async () => {
    await seed("a16", "2026-12-16", { score: 60 });
    await seed("a17", "2026-12-17");
    expect(await getOuraActivity(db, "2026-12-17")).toEqual({ score: 82, activeKcal: 210, goalKcal: 400 });
  });

  it("is null for a day Oura has no activity for", async () => {
    await seed("a16", "2026-12-16");
    expect(await getOuraActivity(db, "2026-12-17")).toBeNull();
  });

  it("keeps missing numbers null, never 0", async () => {
    await seed("a17", "2026-12-17", { score: null, target_calories: undefined });
    expect(await getOuraActivity(db, "2026-12-17")).toEqual({ score: null, activeKcal: 210, goalKcal: null });
  });

  it("uses the newest record when a day has two", async () => {
    await seed("new", "2026-12-17", { score: 90 }, new Date("2026-12-18T10:00:00Z"));
    await seed("old", "2026-12-17", { score: 50 }, new Date("2026-12-17T10:00:00Z"));
    expect((await getOuraActivity(db, "2026-12-17"))?.score).toBe(90);
  });
});

describe("getTodaySummary activity", () => {
  const seedCycle = () =>
    db.insert(cycles).values({
      id: 20261217,
      start: new Date("2026-12-17T06:00:00Z"),
      timezoneOffset: "-06:00",
      scoreState: "SCORED",
    });
  const now = new Date("2026-12-17T20:00:00Z");

  it("is the shown day's activity on an Oura deployment", async () => {
    await seedCycle();
    await seed("a16", "2026-12-16", { score: 60 });
    await seed("a17", "2026-12-17");
    expect((await getTodaySummary(db, now, TZ, ouraWearable)).activity?.score).toBe(82);
  });

  it("is null on a WHOOP deployment", async () => {
    await seedCycle();
    await seed("a17", "2026-12-17");
    expect((await getTodaySummary(db, now, TZ, whoopWearable)).activity).toBeNull();
  });
});
