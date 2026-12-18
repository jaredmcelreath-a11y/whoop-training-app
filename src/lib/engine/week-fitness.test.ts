import { describe, expect, it } from "vitest";
import type { PlannedSessionDraft } from "./week";
import { addDays } from "@/lib/log/dates";
import { buildFitnessWeek, fitnessCardioMin, fitnessTitle } from "./week-fitness";

const day = (rows: PlannedSessionDraft[], date: string) =>
  rows.filter((r) => r.localDate === date).map((r) => `${r.slot}:${r.kind}:${r.title}:${r.durationMin}`);
const MIN = { incline_walk: 20, stairmaster: 25 };
const S = (restDow: number, secondRestDow: number | null) => ({ restDow, secondRestDow, jointStatus: "unrestricted" as const });

describe("buildFitnessWeek", () => {
  it("lays out her week with rest Thursday and Sunday", () => {
    const w = buildFitnessWeek({ weekStart: "2026-12-21", settings: S(3, 6), cardioMin: MIN });
    expect(day(w, "2026-12-21")).toEqual(["0:strength:Upper A:50", "1:incline_walk:Incline walk 20 min:20"]);
    expect(day(w, "2026-12-22")).toEqual(["0:pilates:Pilates 50 min:50"]);
    expect(day(w, "2026-12-23")).toEqual(["0:strength:Lower:50"]);
    expect(day(w, "2026-12-24")).toEqual(["0:rest:Rest:0"]);
    expect(day(w, "2026-12-25")).toEqual(["0:strength:Upper B:50", "1:incline_walk:Incline walk 20 min:20"]);
    expect(day(w, "2026-12-26")).toEqual(["0:stairmaster:Stairmaster 25 min:25"]);
    expect(day(w, "2026-12-27")).toEqual(["0:rest:Rest:0"]);
    expect(w.find((r) => r.title === "Lower")?.details.plyo).toBe(true);
    expect(w.find((r) => r.title === "Upper A")).toMatchObject({
      intensity: "strength",
      details: { template: "upperA", window: 0 },
      ruleIds: ["strength.frequency", "fitness.week"],
    });
    expect(w.find((r) => r.kind === "stairmaster")).toMatchObject({ intensity: "z2", ruleIds: ["fitness.cardio", "fitness.week"] });
    expect(w.find((r) => r.kind === "pilates")).toMatchObject({ intensity: "easy", ruleIds: ["fitness.week"] });
  });

  it("with rest Monday and Thursday: lifts Tue, Fri, Sun; Stairmaster Wed; Pilates Sat", () => {
    const w = buildFitnessWeek({ weekStart: "2026-12-21", settings: S(0, 3), cardioMin: MIN });
    expect(day(w, "2026-12-22")[0]).toBe("0:strength:Upper A:50");
    expect(day(w, "2026-12-23")).toEqual(["0:stairmaster:Stairmaster 25 min:25"]);
    expect(day(w, "2026-12-25")).toEqual(["0:strength:Lower:50"]);
    expect(day(w, "2026-12-26")).toEqual(["0:pilates:Pilates 50 min:50"]);
    expect(day(w, "2026-12-27")[0]).toBe("0:strength:Upper B:50");
  });

  it("with one rest day (Sunday): the same sessions, and the free Thursday is a rest row", () => {
    const w = buildFitnessWeek({ weekStart: "2026-12-21", settings: S(6, null), cardioMin: MIN });
    const kinds = w.map((r) => r.kind).sort();
    expect(kinds).toEqual(["incline_walk", "incline_walk", "pilates", "rest", "rest", "stairmaster", "strength", "strength", "strength"]);
    expect(day(w, "2026-12-24")).toEqual(["0:rest:Rest:0"]);
    expect(day(w, "2026-12-26")).toEqual(["0:stairmaster:Stairmaster 25 min:25"]);
  });

  it("uses the given cardio minutes and no plyo when joint status rules it out", () => {
    const w = buildFitnessWeek({
      weekStart: "2026-12-21",
      settings: { ...S(3, 6), jointStatus: "restricted" },
      cardioMin: { incline_walk: 25, stairmaster: 30 },
    });
    expect(w.filter((r) => r.kind === "incline_walk").map((r) => r.durationMin)).toEqual([25, 25]);
    expect(w.find((r) => r.kind === "stairmaster")?.durationMin).toBe(30);
    expect(w.find((r) => r.title === "Lower")?.details.plyo).toBeUndefined();
  });

  it("rejects a weekStart that is not a Monday", () => {
    expect(() => buildFitnessWeek({ weekStart: "2026-12-22", settings: S(3, 6), cardioMin: MIN })).toThrow(RangeError);
  });

  it("titles the new kinds", () => {
    expect([fitnessTitle("incline_walk", 20), fitnessTitle("stairmaster", 25), fitnessTitle("pilates", 50)]).toEqual([
      "Incline walk 20 min",
      "Stairmaster 25 min",
      "Pilates 50 min",
    ]);
  });
});

// Made-up history: two walks a week (Mon, Fri), oldest first, in the `weeks` weeks before `end` (a Monday).
const walks = (weeks: number, min: number, doneOf: (i: number) => boolean = () => true, end = "2027-02-01") =>
  Array.from({ length: weeks * 2 }, (_, i) => ({
    localDate: addDays(end, -7 * weeks + Math.floor(i / 2) * 7 + (i % 2 ? 4 : 0)),
    durationMin: min,
    done: doneOf(i),
  }));

describe("fitnessCardioMin", () => {
  it("starts at the rule's minutes", () => {
    expect(fitnessCardioMin("incline_walk", [], "2027-02-01")).toBe(20);
    expect(fitnessCardioMin("stairmaster", [], "2027-02-01")).toBe(25);
  });
  it("steps 5 min after 6 weeks with at least 90% done", () => {
    expect(fitnessCardioMin("incline_walk", walks(6, 20), "2027-02-01")).toBe(25);
  });
  it("holds below 90% done", () => {
    expect(fitnessCardioMin("incline_walk", walks(6, 20, (i) => i > 1), "2027-02-01")).toBe(20); // 10 of 12
  });
  it("holds before 6 weeks at the current minutes", () => {
    expect(fitnessCardioMin("incline_walk", walks(5, 20), "2027-02-01")).toBe(20);
    const stepped = [...walks(6, 20, undefined, "2027-01-18"), ...walks(2, 25)];
    expect(fitnessCardioMin("incline_walk", stepped, "2027-02-01")).toBe(25);
  });
  it("never passes the ceiling", () => {
    expect(fitnessCardioMin("incline_walk", walks(6, 30), "2027-02-01")).toBe(30);
    expect(fitnessCardioMin("stairmaster", walks(6, 33), "2027-02-01")).toBe(35);
  });
});
