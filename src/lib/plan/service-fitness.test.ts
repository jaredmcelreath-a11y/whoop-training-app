import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, asc, eq, gte, lte } from "drizzle-orm";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import { cardioEntries, plannedSessions, planSettings, recommendationLog, workouts } from "@/db/schema";
import { addDays, zonedLocalToUtc } from "@/lib/log/dates";

vi.mock("@/lib/engine/season", async (orig) => {
  const real = await orig<typeof import("@/lib/engine/season")>();
  return { ...real, seasonCalendar: vi.fn(real.seasonCalendar) };
});

import { seasonCalendar } from "@/lib/engine/season";
import { getPlanSettings } from "./settings";
import { ensureWeek, markCompletion, regenerateFuture } from "./service";

// All values are invented test data.
const TZ = "America/Chicago";
const AT = (local: string) => new Date(zonedLocalToUtc(local, TZ));
const NOW = AT("2026-12-21T08:00"); // Monday
const WS = "2026-12-21";
let db: Db;

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  await db.delete(recommendationLog);
  await db.delete(plannedSessions);
  await db.delete(planSettings);
  await db.delete(cardioEntries);
  await db.delete(workouts);
  await getPlanSettings(db, NOW, TZ);
  await db.update(planSettings).set({ planKind: "fitness", seasonStart: WS, restDow: 3, secondRestDow: 6, jointStatus: "unrestricted" });
  vi.mocked(seasonCalendar).mockClear();
});
afterEach(() => vi.mocked(seasonCalendar).mockClear());

const weekRows = (ws: string) =>
  db
    .select()
    .from(plannedSessions)
    .where(and(gte(plannedSessions.localDate, ws), lte(plannedSessions.localDate, addDays(ws, 6))))
    .orderBy(asc(plannedSessions.localDate), asc(plannedSessions.slot));
const rowOf = async (date: string, kind: string) => (await weekRows(WS)).find((r) => r.localDate === date && r.kind === kind);
const minutesOf = async (kind: string, ws: string) => (await weekRows(ws)).filter((r) => r.kind === kind).map((r) => r.durationMin);

describe("a fitness plan", () => {
  it("builds her week without touching the season calendar", async () => {
    expect(await ensureWeek(db, WS, NOW, TZ)).toBe(true);
    const rows = await weekRows(WS);
    expect(rows.map((r) => `${r.localDate.slice(8)}:${r.kind}`)).toEqual([
      "21:strength",
      "21:incline_walk",
      "22:pilates",
      "23:strength",
      "24:rest",
      "25:strength",
      "25:incline_walk",
      "26:stairmaster",
      "27:rest",
    ]);
    expect(rows[0].details).toMatchObject({ template: "upperA", week: { index: 0, phase: "fitness", recovery: false } });
    expect((rows[0].details as { prescription?: unknown }).prescription).toBeDefined();
    expect(seasonCalendar).not.toHaveBeenCalled();
  });

  it("writes no rows for a week before the season start", async () => {
    expect(await ensureWeek(db, "2026-12-14", AT("2026-12-14T08:00"), TZ)).toBe(false);
    expect(await weekRows("2026-12-14")).toEqual([]);
  });

  it("steps the walk once after 6 weeks of walks done, and a rebuild doesn't step again", async () => {
    await db.update(planSettings).set({ seasonStart: "2026-11-02" });
    // 6 weeks of done 20-min walks (Mon and Fri) before 2026-12-14.
    const rows = [];
    for (let w = 0; w < 6; w++) {
      for (const d of [0, 4]) {
        rows.push({
          localDate: addDays("2026-11-02", 7 * w + d),
          slot: 1,
          kind: "incline_walk" as const,
          title: "Incline walk 20 min",
          durationMin: 20,
          intensity: "z2" as const,
          details: {},
          ruleIds: ["fitness.cardio"],
          weekStart: addDays("2026-11-02", 7 * w),
          status: "done" as const,
          completedManual: true,
        });
      }
    }
    await db.insert(plannedSessions).values(rows);
    const monday = AT("2026-12-14T08:00");
    await ensureWeek(db, "2026-12-14", monday, TZ);
    expect(await minutesOf("incline_walk", "2026-12-14")).toEqual([25, 25]);
    await regenerateFuture(db, "2026-12-16", AT("2026-12-16T08:00"), TZ);
    expect(await minutesOf("incline_walk", "2026-12-14")).toEqual([25, 25]);
  });

  it("a mid-week rebuild after Monday's Upper A never plans a second Upper A, Stairmaster or Pilates", async () => {
    await ensureWeek(db, WS, NOW, TZ);
    const upperA = (await rowOf(WS, "strength"))!;
    await db.update(plannedSessions).set({ status: "done", completedManual: true }).where(eq(plannedSessions.id, upperA.id));
    // Rest days move to Tuesday and Sunday on Wednesday.
    await db.update(planSettings).set({ restDow: 1, secondRestDow: 6 });
    await regenerateFuture(db, "2026-12-23", AT("2026-12-23T08:00"), TZ);
    const rows = await weekRows(WS);
    const kinds = rows.map((r) => (r.kind === "strength" ? (r.details as { template: string }).template : r.kind));
    expect(kinds.filter((k) => k === "upperA")).toHaveLength(1);
    expect(kinds.filter((k) => k === "lower")).toHaveLength(1);
    expect(kinds.filter((k) => k === "upperB")).toHaveLength(1);
    expect(kinds.filter((k) => k === "stairmaster")).toHaveLength(1);
    expect(kinds.filter((k) => k === "pilates")).toHaveLength(1);
    // Every day still has a row.
    expect(new Set(rows.map((r) => r.localDate)).size).toBe(7);
  });

  it("completes walks and Pilates from matching wearable workouts only", async () => {
    await ensureWeek(db, WS, NOW, TZ);
    await db.insert(cardioEntries).values([
      { kind: "run", startedAt: AT("2026-12-21T07:00"), localDate: "2026-12-21", durationS: 1200 },
      { kind: "run", startedAt: AT("2026-12-22T07:00"), localDate: "2026-12-22", durationS: 1200 },
    ]);
    await db.insert(workouts).values([
      { id: "o-walk", start: AT("2026-12-21T18:00"), end: AT("2026-12-21T18:25"), timezoneOffset: "-06:00", sportName: "walking", scoreState: "SCORED" },
      { id: "o-pilates", start: AT("2026-12-22T18:00"), end: AT("2026-12-22T18:50"), timezoneOffset: "-06:00", sportName: "pilates", scoreState: "SCORED" },
      { id: "o-generic", start: AT("2026-12-26T09:00"), end: AT("2026-12-26T09:30"), timezoneOffset: "-06:00", sportName: "activity", scoreState: "SCORED" },
    ]);
    await markCompletion(db, "2026-12-21", TZ);
    await markCompletion(db, "2026-12-22", TZ);
    await markCompletion(db, "2026-12-26", TZ);
    expect(await rowOf("2026-12-21", "incline_walk")).toMatchObject({ status: "done", completedRef: "whoop:o-walk" });
    expect(await rowOf("2026-12-22", "pilates")).toMatchObject({ status: "done", completedRef: "whoop:o-pilates" });
    // The logged runs and the generic activity complete nothing.
    expect(await rowOf("2026-12-21", "strength")).toMatchObject({ status: "planned", completedRef: null });
    expect(await rowOf("2026-12-26", "stairmaster")).toMatchObject({ status: "planned", completedRef: null });
  });

  it("a logged Stairmaster completes the Stairmaster, never the Pilates", async () => {
    await ensureWeek(db, WS, NOW, TZ);
    await db.insert(cardioEntries).values([
      { kind: "stairmaster", startedAt: AT("2026-12-22T07:00"), localDate: "2026-12-22", durationS: 1500, indoor: true },
      { kind: "stairmaster", startedAt: AT("2026-12-26T07:00"), localDate: "2026-12-26", durationS: 1500, indoor: true },
    ]);
    await markCompletion(db, "2026-12-22", TZ);
    await markCompletion(db, "2026-12-26", TZ);
    expect(await rowOf("2026-12-22", "pilates")).toMatchObject({ status: "planned", completedRef: null });
    expect(await rowOf("2026-12-26", "stairmaster")).toMatchObject({ status: "done", completedRef: expect.stringMatching(/^cardio:/) });
  });

  const tally = async () => {
    const rows = await weekRows(WS);
    const name = (r: (typeof rows)[number]) =>
      r.kind === "strength"
        ? (r.details as { template: string }).template
        : r.kind;
    const count = (k: string) => rows.filter((r) => name(r) === k).length;
    return { rows, name, count };
  };

  it("a rebuild after rest days move later in the week still plans all three lifts", async () => {
    // Rest Mon+Thu: Tue Upper A, Wed Stairmaster, Fri Lower, Sat Pilates, Sun Upper B.
    await db.update(planSettings).set({ restDow: 0, secondRestDow: 3 });
    await ensureWeek(db, WS, NOW, TZ);
    const upperA = (await rowOf("2026-12-22", "strength"))!;
    await db
      .update(plannedSessions)
      .set({ status: "done", completedManual: true })
      .where(eq(plannedSessions.id, upperA.id));
    const stair = (await rowOf("2026-12-23", "stairmaster"))!;
    await db
      .update(plannedSessions)
      .set({ status: "done", completedManual: true })
      .where(eq(plannedSessions.id, stair.id));
    // On Thursday rest moves to Thu+Sun: Fri and Sat are the only days left to train.
    await db.update(planSettings).set({ restDow: 3, secondRestDow: 6 });
    await regenerateFuture(db, "2026-12-24", AT("2026-12-24T08:00"), TZ);
    const { count } = await tally();
    expect([
      count("upperA"),
      count("lower"),
      count("upperB"),
      count("stairmaster"),
    ]).toEqual([1, 1, 1, 1]);
  });

  it("a rebuild places a Stairmaster whose new slot is already past on a free day", async () => {
    await ensureWeek(db, WS, NOW, TZ);
    for (const [date, kind] of [
      ["2026-12-21", "strength"],
      ["2026-12-22", "pilates"],
    ] as const) {
      const r = (await rowOf(date, kind))!;
      await db
        .update(plannedSessions)
        .set({ status: "done", completedManual: true })
        .where(eq(plannedSessions.id, r.id));
    }
    // On Wednesday rest moves to Wed+Sun.
    await db.update(planSettings).set({ restDow: 2, secondRestDow: 6 });
    await regenerateFuture(db, "2026-12-23", AT("2026-12-23T08:00"), TZ);
    const { rows, name, count } = await tally();
    expect([
      count("upperA"),
      count("lower"),
      count("upperB"),
      count("stairmaster"),
      count("pilates"),
    ]).toEqual([1, 1, 1, 1, 1]);
    const at = (d: string) => rows.filter((r) => r.localDate === d).map(name);
    expect(at("2026-12-23")).toEqual(["rest"]);
    expect(at("2026-12-27")).toEqual(["rest"]);
    // Lower and Upper B are spaced (Thu, Sat); Upper B keeps its walk.
    expect(at("2026-12-24")).toEqual(["lower"]);
    expect(at("2026-12-25")).toEqual(["stairmaster"]);
    expect(at("2026-12-26")).toEqual(["upperB", "incline_walk"]);
  });
});
