import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import {
  bodyScans,
  cycles,
  energyEstimates,
  nutritionDays,
  nutritionSettings,
  plannedSessions,
  planSettings,
  recommendationLog,
  waterEntries,
  weightEntries,
  whoopRaw,
  workouts,
} from "@/db/schema";

// Her deployment's wearable, switchable per test (the app reads it from the env).
const deploy = vi.hoisted(() => ({ wearable: "whoop" as "whoop" | "oura" }));
vi.mock("@/lib/app-config", async (orig) => {
  const real = await orig<typeof import("@/lib/app-config")>();
  return { ...real, appConfig: (source?: Record<string, string | undefined>) => ({ ...real.appConfig(source), wearable: deploy.wearable }) };
});

vi.mock("@/lib/engine/season", async (orig) => {
  const real = await orig<typeof import("@/lib/engine/season")>();
  return { ...real, seasonCalendar: vi.fn(real.seasonCalendar) };
});

import { seasonCalendar } from "@/lib/engine/season";
import { KG_PER_LB } from "@/lib/engine/nutrients";
import { RULES } from "@/lib/engine/rules/catalog";
import { addDays, zonedLocalToUtc } from "@/lib/log/dates";
import { getPlanSettings } from "@/lib/plan/settings";
import { getNutritionSettings, updateNutritionSettings } from "./settings";
import { getDayNutrition, NEED } from "./service";

// All values are invented test data.
const TZ = "America/Chicago";
const NOW = new Date(zonedLocalToUtc("2026-12-21T12:00", TZ)); // Monday
const MON = "2026-12-21";
const THU = "2026-12-24";
const SAT = "2026-12-26";
let db: Db;

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  for (const t of [recommendationLog, plannedSessions, planSettings, nutritionSettings, energyEstimates, nutritionDays, waterEntries, weightEntries, bodyScans, cycles, workouts, whoopRaw]) {
    await db.delete(t);
  }
  await getPlanSettings(db, NOW, TZ);
  await db.update(planSettings).set({ planKind: "fitness", seasonStart: MON, restDow: 3, secondRestDow: 6 });
  await getNutritionSettings(db);
  await updateNutritionSettings(db, { bodyGoal: "lose", refProfile: "female_31_50" });
  vi.mocked(seasonCalendar).mockClear();
  deploy.wearable = "whoop";
});

/** Burn estimate 2400 for her week, 150 lb the week before, and a scan (100 lb lean). */
async function seedBody() {
  await db.insert(energyEstimates).values({ weekStart: MON, tdeeKcal: 2400, confidence: "low", method: "initial" });
  for (let i = 1; i <= 7; i++) await db.insert(weightEntries).values({ localDate: addDays(MON, -i), weightLb: 150 });
  await db.insert(bodyScans).values({ scannedOn: addDays(MON, -10), leanMassLb: 100, weightLb: 150, source: "test" });
}

describe("her lose-goal targets", () => {
  it("her weekly target is the burn estimate minus the lose deficit, without the season calendar", async () => {
    await seedBody();
    const n = await getDayNutrition(db, MON, NOW, TZ);
    expect(n.energy?.weeklyAvgKcal).toBeCloseTo(2400 - 375, 6);
    expect(n.energy?.surplusKcal).toBeCloseTo(-375, 6);
    expect(n.energy?.reasons.some((r) => r.ruleId === "nutrition.loseRate")).toBe(true);
    expect(seasonCalendar).not.toHaveBeenCalled();
  });

  it("her protein is the lose dose", async () => {
    await seedBody();
    const n = await getDayNutrition(db, MON, NOW, TZ);
    expect(n.targets?.proteinG).toBe(Math.round(RULES["nutrition.loseRate"].params.proteinGPerKg * 150 * KG_PER_LB));
  });

  it("a Stairmaster day swings kcal above a rest day", async () => {
    await seedBody();
    const mon = await getDayNutrition(db, MON, NOW, TZ);
    const thu = await getDayNutrition(db, THU, NOW, TZ);
    const sat = await getDayNutrition(db, SAT, NOW, TZ);
    expect(mon.targets!.floorApplied).toBe(false);
    expect(mon.targets!.kcal).toBeGreaterThan(thu.targets!.kcal);
    expect(sat.targets!.kcal).toBeGreaterThan(thu.targets!.kcal);
  });

  it("no weigh-ins: asks for a weight, never a gain start", async () => {
    await db.insert(energyEstimates).values({ weekStart: MON, tdeeKcal: 2400, confidence: "low", method: "initial" });
    const n = await getDayNutrition(db, MON, NOW, TZ);
    expect(n.needs).toContain(NEED.weight);
    expect(n.needs).not.toContain(NEED.gainStart);
    expect(n.needs).not.toContain(NEED.gainWeight);
    expect(n.targets).toBeNull();
  });
});

describe("lose without a body scan", () => {
  it("asks for a scan with the reason the lose rate needs one", async () => {
    await db.insert(energyEstimates).values({ weekStart: MON, tdeeKcal: 2100, confidence: "low", method: "initial" });
    for (let i = 1; i <= 7; i++) await db.insert(weightEntries).values({ localDate: addDays(MON, -i), weightLb: 150 });
    const n = await getDayNutrition(db, MON, NOW, TZ);
    expect(n.needs).toContain(NEED.loseScan);
    expect(n.needs).not.toContain(NEED.scan);
  });

  it("the owner's goals keep the plain scan prompt", async () => {
    await updateNutritionSettings(db, { bodyGoal: "recomp" });
    await db.insert(energyEstimates).values({ weekStart: MON, tdeeKcal: 2100, confidence: "low", method: "initial" });
    const n = await getDayNutrition(db, MON, NOW, TZ);
    expect(n.needs).toContain(NEED.scan);
    expect(n.needs).not.toContain(NEED.loseScan);
  });
});

describe("no burn estimate on Oura", () => {
  it("asks for Oura days, not WHOOP days", async () => {
    deploy.wearable = "oura";
    const n = await getDayNutrition(db, MON, NOW, TZ);
    expect(n.needs).toContain(NEED.burnOura);
    expect(n.needs).not.toContain(NEED.burn);
    expect(NEED.burnOura).toMatch(/days of Oura data/);
  });
});
