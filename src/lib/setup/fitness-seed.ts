import { count, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { cardioEntries, plannedSessions, planSettings, strengthSessions, weightEntries, whoopConnection } from "@/db/schema";
import { addDays, localDate } from "@/lib/log/dates";
import { updateNutritionSettings, getNutritionSettings } from "@/lib/nutrition/settings";
import { ensureWeek, regenerateFuture } from "@/lib/plan/service";
import { firstMondayOnOrAfter, getPlanSettings, updatePlanSettings } from "@/lib/plan/settings";

export type FitnessSeedInput = { now: Date; tz: string; refProfile: "female_19_30" | "female_31_50" };
/** `created`: the sessions in her first week. */
export type FitnessSeedResult = { seasonStart: string; raceDate: string; created: number };

/** The database belongs to a triathlon deployment (the owner's): nothing was written. */
export class OwnerDatabaseError extends Error {
  constructor(why: string) {
    super(`Refusing to set up a fitness plan here: ${why}. Is DATABASE_URL her database?`);
    this.name = "OwnerDatabaseError";
  }
}

/** 52 weeks: her race fields are placeholders (spec decision 5), still on a Monday. */
const PLACEHOLDER_RACE_DAYS = 364;

/**
 * Sets up a new database as her deployment: a fitness plan resting Thursday and Sunday, the lose
 * goal, her reference profile, and her weeks built from the Monday on or after today. Safe to run
 * again. Refuses, before any write, a database with a WHOOP connection or with logged training or
 * weights on a triathlon plan. A fresh deployment that was opened before setup (a default row and
 * auto-built weeks, nothing logged) is fine. A re-run on a fitness plan changes nothing.
 */
export async function seedFitnessDeployment(db: Db, i: FitnessSeedInput): Promise<FitnessSeedResult> {
  const [whoop] = await db.select({ n: count() }).from(whoopConnection);
  if (whoop.n > 0) throw new OwnerDatabaseError("it has a WHOOP connection");
  const [row] = await db.select({ planKind: planSettings.planKind, seasonStart: planSettings.seasonStart }).from(planSettings).where(eq(planSettings.id, 1));
  if (row?.planKind === "triathlon") {
    for (const [name, table] of [["lifts", strengthSessions], ["cardio", cardioEntries], ["weights", weightEntries]] as const) {
      const [c] = await db.select({ n: count() }).from(table);
      if (c.n > 0) throw new OwnerDatabaseError(`it has logged ${name} on a triathlon plan`);
    }
  }

  const today = localDate(i.now, i.tz);
  if (row?.planKind === "fitness") {
    // Already set up: never overwrite what she has changed since (rest days, goal, profile).
    const current = await getPlanSettings(db, i.now, i.tz);
    const [first] = await db.select({ n: count() }).from(plannedSessions).where(eq(plannedSessions.weekStart, current.seasonStart));
    return { seasonStart: current.seasonStart, raceDate: current.raceDate, created: first.n };
  }
  const seasonStart = firstMondayOnOrAfter(today);
  const raceDate = addDays(seasonStart, PLACEHOLDER_RACE_DAYS);

  await getPlanSettings(db, i.now, i.tz);
  // The plan kind first, so the patch below is validated as a fitness plan.
  await db.update(planSettings).set({ planKind: "fitness" }).where(eq(planSettings.id, 1));
  await updatePlanSettings(db, {
    seasonStart,
    raceDate,
    restDow: 3,
    secondRestDow: 6,
    goalSec: null,
    runRaceDate: null,
    runRaceGoalSecPerMi: null,
    jointStatus: "unrestricted",
  });
  await getNutritionSettings(db);
  await updateNutritionSettings(db, { bodyGoal: "lose", refProfile: i.refProfile });
  // From today, so nothing built for the default triathlon row survives before her start; then her
  // first week, which nothing has built yet on a fresh database.
  await regenerateFuture(db, today, i.now, i.tz);
  await ensureWeek(db, seasonStart, i.now, i.tz);
  const [first] = await db.select({ n: count() }).from(plannedSessions).where(eq(plannedSessions.weekStart, seasonStart));
  return { seasonStart, raceDate, created: first.n };
}
