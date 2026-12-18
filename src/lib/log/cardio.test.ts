import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import { cardioEntries, painEntries } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  addCardio,
  cardioFormToInput,
  deleteCardio,
  formatCardio,
  cardioParts,
  cardioWeeks,
  recentCardio,
  runEndedAt,
} from "./cardio";
import { addPain, addPains } from "./pain";
import { CardioInput } from "./validate";

const TZ = "America/Chicago";
let db: Db;

beforeAll(async () => {
  db = await createTestDb();
});
afterEach(async () => {
  await db.delete(painEntries);
  await db.delete(cardioEntries);
});

const base = {
  startedAt: "2026-10-20T06:00:00-05:00",
  avgWatts: null,
  inclinePct: null,
  poolLength: null,
  indoor: true,
  notes: "",
};

function input(
  v: Partial<CardioInput> & Pick<CardioInput, "kind" | "durationMin" | "distance" | "unit">,
) {
  return CardioInput.parse({ ...base, ...v });
}

describe("addCardio", () => {
  it("stores a 1,500 yd swim in meters with a default 25 yd pool", async () => {
    const { id } = await addCardio(
      db,
      input({ kind: "swim", durationMin: 32, distance: 1500, unit: "yd" }),
      TZ,
    );
    const [row] = await db.select().from(cardioEntries).where(eq(cardioEntries.id, id));
    expect(row.distanceM).toBeCloseTo(1371.6, 6);
    expect(row.poolLengthM).toBeCloseTo(22.86, 6);
    expect(row.durationS).toBe(1920);
    expect(row.localDate).toBe("2026-10-20");
    expect(row.whoopWorkoutId).toBeNull();
    expect(formatCardio(row)).toBe("Swim · 1,500 yd · 32 min · 2:08 /100yd");
  });

  it("converts a given pool length with the swim's unit", async () => {
    const { id } = await addCardio(
      db,
      input({ kind: "swim", durationMin: 30, distance: 1000, unit: "m", poolLength: 50 }),
      TZ,
    );
    const [row] = await db.select().from(cardioEntries).where(eq(cardioEntries.id, id));
    expect(row.poolLengthM).toBe(50);
    expect(row.distanceM).toBe(1000);
  });

  it("takes a swim distance in feet", async () => {
    const { id } = await addCardio(db, input({ kind: "swim", durationMin: 30, distance: 3000, unit: "ft" }), TZ);
    const [row] = await db.select().from(cardioEntries).where(eq(cardioEntries.id, id));
    expect(row.distanceM).toBeCloseTo(914.4, 6);
  });

  it("allows feet only for a swim", () => {
    expect(CardioInput.safeParse({ ...base, kind: "swim", durationMin: 30, distance: 3000, unit: "ft" }).success).toBe(true);
    expect(CardioInput.safeParse({ ...base, kind: "run", durationMin: 30, distance: 3000, unit: "ft" }).success).toBe(false);
  });


  it("files an 11:30 pm Chicago run under that Chicago date and leaves pool length empty", async () => {
    const { id } = await addCardio(
      db,
      input({
        kind: "run",
        durationMin: 20,
        distance: 2,
        unit: "mi",
        startedAt: "2026-10-20T23:30:00-05:00",
      }),
      TZ,
    );
    const [row] = await db.select().from(cardioEntries).where(eq(cardioEntries.id, id));
    expect(row.localDate).toBe("2026-10-20");
    expect(row.poolLengthM).toBeNull();
  });

  it("rounds a fractional duration to whole seconds", async () => {
    const { id } = await addCardio(
      db,
      input({ kind: "run", durationMin: 24.1667, distance: 2, unit: "mi" }),
      TZ,
    );
    const [row] = await db.select().from(cardioEntries).where(eq(cardioEntries.id, id));
    expect(row.durationS).toBe(1450);
  });
});

describe("cardioWeeks", () => {
  it("groups by Monday week, newest first, with friendly labels", () => {
    const rows = ["2026-12-15", "2026-12-14", "2026-12-09", "2026-11-30"].map((localDate) => ({ localDate }));
    expect(cardioWeeks(rows, "2026-12-15").map((g) => [g.label, g.rows.length])).toEqual([
      ["This Week", 2],
      ["Last Week", 1],
      ["Week of Nov 30", 1],
    ]);
  });
});

describe("cardioParts", () => {
  it("puts kind and distance in the title, time and pace in the stats", () => {
    expect(cardioParts({ kind: "swim", durationS: 1920, distanceM: 1371.6, avgWatts: null })).toEqual({ title: "Swim · 1,500 yd", stats: "32 min · 2:08 /100yd" });
    expect(cardioParts({ kind: "bike", durationS: 2700, distanceM: null, avgWatts: 145 })).toEqual({ title: "Bike", stats: "45 min · 145 W" });
  });
});

describe("formatCardio", () => {
  const row = (v: Partial<Parameters<typeof formatCardio>[0]>) => ({
    kind: "run" as const,
    durationS: 0,
    distanceM: null,
    avgWatts: null,
    ...v,
  });

  it("formats a run with m:ss duration and pace per mile", () => {
    expect(formatCardio(row({ kind: "run", durationS: 1450, distanceM: 2 * 1609.344 }))).toBe(
      "Run · 2.0 mi · 24:10 · 12:05 /mi",
    );
  });
  it("formats a run of an hour or more as h:mm:ss", () => {
    expect(formatCardio(row({ kind: "run", durationS: 3900, distanceM: 6 * 1609.344 }))).toBe(
      "Run · 6.0 mi · 1:05:00 · 10:50 /mi",
    );
  });
  it("formats a swim with pace per 100 yd", () => {
    expect(formatCardio(row({ kind: "swim", durationS: 1920, distanceM: 1371.6 }))).toBe(
      "Swim · 1,500 yd · 32 min · 2:08 /100yd",
    );
  });
  it("formats a bike with watts and no pace", () => {
    expect(
      formatCardio(row({ kind: "bike", durationS: 2700, distanceM: 10 * 1609.344, avgWatts: 145 })),
    ).toBe("Bike · 10.0 mi · 45 min · 145 W");
  });
  it("formats a long bike as h:mm:ss and skips missing distance and watts", () => {
    expect(formatCardio(row({ kind: "bike", durationS: 3900 }))).toBe("Bike · 1:05:00");
  });
});

describe("recentCardio and deleteCardio", () => {
  it("lists newest first and deleting a run keeps its pain entries, unlinked", async () => {
    const a = await addCardio(
      db,
      input({ kind: "bike", durationMin: 45, distance: 10, unit: "mi" }),
      TZ,
    );
    const b = await addCardio(
      db,
      input({
        kind: "run",
        durationMin: 20,
        distance: 2,
        unit: "mi",
        startedAt: "2026-10-21T06:00:00-05:00",
      }),
      TZ,
    );
    expect((await recentCardio(db)).map((r) => r.id)).toEqual([b.id, a.id]);
    expect(await recentCardio(db, 1)).toHaveLength(1);

    await addPain(
      db,
      { area: "knee", side: "both", score: 4, context: "after_run" },
      new Date(),
      TZ,
      b.id,
    );
    await deleteCardio(db, b.id);
    expect((await recentCardio(db)).map((r) => r.id)).toEqual([a.id]);
    const pain = await db.select().from(painEntries);
    expect(pain).toHaveLength(1);
    expect(pain[0].cardioEntryId).toBeNull();
  });
});

describe("cardioFormToInput", () => {
  function fd(v: Record<string, string>) {
    const f = new FormData();
    for (const [k, val] of Object.entries(v)) f.set(k, val);
    return f;
  }

  it("converts the Chicago start time to UTC and makes swims indoor", () => {
    const r = cardioFormToInput(
      fd({
        kind: "swim",
        startedAt: "2026-11-04T06:00",
        durationMin: "32",
        distance: "1500",
        unit: "yd",
        poolLength: "",
      }),
      TZ,
    );
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.startedAt).toBe("2026-11-04T12:00:00.000Z");
    expect(r.data.indoor).toBe(true);
    expect(r.data.poolLength).toBeNull();
    expect(r.data.avgWatts).toBeNull();
  });

  it("reads the swim's nonstop checkbox and stores it; other kinds are never nonstop", async () => {
    const swim = cardioFormToInput(
      fd({ kind: "swim", startedAt: "2026-12-03T06:00", durationMin: "25", distance: "1100", unit: "yd", nonstop: "on" }),
      TZ,
    );
    expect(swim.success && swim.data.nonstop).toBe(true);
    if (!swim.success) return;
    const { id } = await addCardio(db, swim.data, TZ);
    const [row] = await db.select().from(cardioEntries).where(eq(cardioEntries.id, id));
    expect(row.nonstop).toBe(true);
    const run = cardioFormToInput(fd({ kind: "run", startedAt: "2026-12-03T06:00", durationMin: "25", distance: "2", unit: "mi", nonstop: "on" }), TZ);
    expect(run.success && run.data.nonstop).toBe(false);
  });

  it("reads the run's indoor checkbox and ignores fields that don't apply", () => {
    const r = cardioFormToInput(
      fd({
        kind: "run",
        startedAt: "2026-07-01T06:00",
        durationMin: "24",
        distance: "2",
        unit: "mi",
        inclinePct: "1",
        avgWatts: "200",
        poolLength: "25",
      }),
      TZ,
    );
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.startedAt).toBe("2026-07-01T11:00:00.000Z");
    expect(r.data.indoor).toBe(false);
    expect(r.data.inclinePct).toBeNull(); // incline is a treadmill setting
    expect(r.data.avgWatts).toBeNull();
    expect(r.data.poolLength).toBeNull();
  });

  const at = { startedAt: "2026-07-01T06:00", durationMin: "45", distance: "12", unit: "mi" };
  it("keeps the incline for a treadmill run", () => {
    const r = cardioFormToInput(fd({ kind: "run", ...at, distance: "3", indoor: "on", inclinePct: "1" }), TZ);
    expect(r.success && r.data.inclinePct).toBe(1);
  });

  it("reads the stationary bike checkbox and keeps watts only for it", () => {
    const gym = cardioFormToInput(fd({ kind: "bike", ...at, indoor: "on", avgWatts: "150" }), TZ);
    expect(gym.success && [gym.data.indoor, gym.data.avgWatts]).toEqual([true, 150]);
    const road = cardioFormToInput(fd({ kind: "bike", ...at, avgWatts: "150" }), TZ);
    expect(road.success && [road.data.indoor, road.data.avgWatts]).toEqual([false, null]);
  });

  it("takes a swim distance in miles", () => {
    const r = cardioFormToInput(fd({ kind: "swim", ...at, distance: "0.75" }), TZ);
    expect(r.success && r.data.unit).toBe("mi");
  });

  it("rejects a bad start time and a bad number", () => {
    expect(
      cardioFormToInput(fd({ kind: "run", startedAt: "", durationMin: "24", unit: "mi" }), TZ)
        .success,
    ).toBe(false);
    expect(
      cardioFormToInput(
        fd({ kind: "run", startedAt: "2026-07-01T06:00", durationMin: "1,5", unit: "mi" }),
        TZ,
      ).success,
    ).toBe(false);
  });
});

describe("runEndedAt", () => {
  it("is the start plus the duration", () => {
    expect(runEndedAt(new Date("2026-10-20T11:00:00Z"), 2700)).toEqual(
      new Date("2026-10-20T11:45:00Z"),
    );
  });

  it("dates after-run pain by when the run ended, not when it was logged", async () => {
    // Started 23:30 local on Oct 19, ran 45 min, logged the next evening.
    const [run] = await db
      .insert(cardioEntries)
      .values({
        kind: "run",
        startedAt: new Date("2026-10-19T23:30:00-05:00"),
        localDate: "2026-10-19",
        durationS: 2700,
      })
      .returning();
    const end = runEndedAt(run.startedAt, run.durationS);
    const knee = { area: "knee", side: "both", score: 3, context: "after_run" } as const;
    await addPains(db, [knee], end, TZ, run.id);
    const [p] = await db.select().from(painEntries);
    expect(p.loggedAt).toEqual(new Date("2026-10-20T00:15:00-05:00"));
    expect(p.localDate).toBe("2026-10-20");
  });
});

describe("fitness cardio kinds", () => {
  const form = (o: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.set(k, v);
    return f;
  };

  it("reads an incline walk with incline and no watts", () => {
    const r = cardioFormToInput(form({ kind: "incline_walk", startedAt: "2026-12-21T07:00", durationMin: "30", inclinePct: "12", avgWatts: "150" }), TZ);
    expect(r.success && [r.data.kind, r.data.inclinePct, r.data.avgWatts, r.data.indoor]).toEqual(["incline_walk", 12, null, true]);
  });

  it("reads a Stairmaster with no distance", () => {
    const r = cardioFormToInput(form({ kind: "stairmaster", startedAt: "2026-12-21T07:00", durationMin: "25", distance: "2" }), TZ);
    expect(r.success && [r.data.kind, r.data.distance, r.data.indoor]).toEqual(["stairmaster", null, true]);
  });

  it("names the new kinds", () => {
    expect(formatCardio({ kind: "incline_walk", durationS: 1800, distanceM: null, avgWatts: null, inclinePct: 12 })).toBe("Incline walk · 30 min · 12% incline");
    expect(cardioParts({ kind: "incline_walk", durationS: 1800, distanceM: null, avgWatts: null, inclinePct: 12 })).toEqual({ title: "Incline walk", stats: "30 min · 12% incline" });
    expect(cardioParts({ kind: "stairmaster", durationS: 1500, distanceM: null, avgWatts: null })).toEqual({ title: "Stairmaster", stats: "25 min" });
  });

  it("stores an incline walk", async () => {
    const { id } = await addCardio(db, input({ kind: "incline_walk", durationMin: 30, distance: null, unit: "mi", inclinePct: 12 }), TZ);
    const [row] = await db.select().from(cardioEntries).where(eq(cardioEntries.id, id));
    expect([row.kind, row.inclinePct, row.indoor]).toEqual(["incline_walk", 12, true]);
  });
});
