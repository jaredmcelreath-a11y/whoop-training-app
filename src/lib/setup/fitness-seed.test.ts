import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import { nutritionSettings, plannedSessions, planSettings, strengthSessions, whoopConnection } from "@/db/schema";
import { addDays } from "@/lib/log/dates";
import { getNutritionSettings, updateNutritionSettings } from "@/lib/nutrition/settings";
import { DEFAULT_RACE_DATE, getPlanSettings, updatePlanSettings } from "@/lib/plan/settings";
import { OwnerDatabaseError, seedFitnessDeployment } from "./fitness-seed";

const TZ = "America/Chicago";
// Wednesday 2027-01-06 noon local: her season starts Monday 2027-01-11.
const NOW = new Date("2027-01-06T18:00:00Z");
const MON = "2027-01-11";

let db: Db;
beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  for (const t of [plannedSessions, strengthSessions, whoopConnection, planSettings, nutritionSettings]) await db.delete(t);
});

const seed = () => seedFitnessDeployment(db, { now: NOW, tz: TZ, refProfile: "female_31_50" });
const sessionsOn = (d: string) => db.select().from(plannedSessions).where(eq(plannedSessions.localDate, d));

describe("seedFitnessDeployment", () => {
  it("seeds a fresh database as her fitness plan", async () => {
    const r = await seed();
    expect(r).toMatchObject({ seasonStart: MON, raceDate: addDays(MON, 364) });
    expect(r.created).toBeGreaterThan(0);
    const ps = await getPlanSettings(db, NOW, TZ);
    expect(ps).toMatchObject({ planKind: "fitness", restDow: 3, secondRestDow: 6, goalSec: null, runRaceDate: null, jointStatus: "unrestricted" });
    const ns = await getNutritionSettings(db);
    expect([ns.bodyGoal, ns.refProfile]).toEqual(["lose", "female_31_50"]);
    expect((await sessionsOn(addDays(MON, 2))).some((s) => s.kind === "strength")).toBe(true);
    expect((await sessionsOn(addDays(MON, 3))).every((s) => s.kind === "rest")).toBe(true);
  });

  it("never uses the owner's race date", async () => {
    expect((await seed()).raceDate).not.toBe(DEFAULT_RACE_DATE);
  });

  it("running twice changes nothing", async () => {
    const a = await seed();
    const countA = (await db.select().from(plannedSessions)).length;
    const b = await seed();
    expect([b.seasonStart, b.raceDate]).toEqual([a.seasonStart, a.raceDate]);
    expect((await db.select().from(plannedSessions)).length).toBe(countA);
  });

  it("a later re-run keeps the settings she changed", async () => {
    await seed();
    await updatePlanSettings(db, { restDow: 2, secondRestDow: 5, jointStatus: "caution" });
    await updateNutritionSettings(db, { bodyGoal: "recomp" });
    await seed();
    expect(await getPlanSettings(db, NOW, TZ)).toMatchObject({ restDow: 2, secondRestDow: 5, jointStatus: "caution" });
    expect((await getNutritionSettings(db)).bodyGoal).toBe("recomp");
  });

  it("works on her app opened before setup (default row and built weeks, nothing logged)", async () => {
    await getPlanSettings(db, new Date("2027-01-01T18:00:00Z"), TZ);
    await db.insert(plannedSessions).values({ localDate: "2027-01-04", slot: 0, kind: "run", title: "Easy run", durationMin: 30, intensity: "z2", details: {}, ruleIds: [], weekStart: "2027-01-04" });
    await db.insert(plannedSessions).values({ localDate: "2027-01-08", slot: 0, kind: "bike", title: "Easy ride", durationMin: 45, intensity: "z2", details: {}, ruleIds: [], weekStart: "2027-01-04" });
    const r = await seed();
    expect(r.seasonStart).toBe(MON);
    expect((await getPlanSettings(db, NOW, TZ)).planKind).toBe("fitness");
    // A triathlon session left between today and her start is gone.
    expect(await sessionsOn("2027-01-08")).toEqual([]);
  });

  it("refuses the owner's database and writes nothing", async () => {
    await getPlanSettings(db, NOW, TZ);
    await db.insert(strengthSessions).values({ startedAt: new Date("2026-12-01T12:00:00Z"), localDate: "2026-12-01" });
    await expect(seed()).rejects.toBeInstanceOf(OwnerDatabaseError);
    expect((await getPlanSettings(db, NOW, TZ)).planKind).toBe("triathlon");

    await db.delete(strengthSessions);
    await db.insert(whoopConnection).values({ accessTokenEnc: "x", refreshTokenEnc: "y", expiresAt: NOW, scope: "s" });
    await expect(seed()).rejects.toBeInstanceOf(OwnerDatabaseError);
    expect((await getNutritionSettings(db)).bodyGoal).toBe("gain");
  });
});
