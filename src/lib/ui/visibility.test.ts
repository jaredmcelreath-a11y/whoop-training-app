import { describe, expect, it } from "vitest";
import { visibility } from "./visibility";

const whoop = { id: "whoop" as const, hasStrain: true };
const oura = { id: "oura" as const, hasStrain: false };
const RACE = ["raceProjection", "season", "raceSettings", "enduranceProgress"] as const;

describe("visibility", () => {
  it("the owner's app shows everything", () => {
    expect(Object.values(visibility("triathlon", whoop)).every(Boolean)).toBe(true);
  });

  it("her app hides race and WHOOP pieces", () => {
    expect(Object.values(visibility("fitness", oura)).some(Boolean)).toBe(false);
  });

  it("each piece follows its own input", () => {
    const a = visibility("triathlon", oura);
    expect([a.strain, a.whoopWeekly]).toEqual([false, false]);
    for (const k of RACE) expect(a[k], k).toBe(true);
    const b = visibility("fitness", whoop);
    expect([b.strain, b.whoopWeekly]).toEqual([true, true]);
    for (const k of RACE) expect(b[k], k).toBe(false);
  });
});
