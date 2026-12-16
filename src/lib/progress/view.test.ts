import { describe, expect, it } from "vitest";
import type { ScanDelta } from "./series";
import { gainLine, liftChart, minSec, paceLabel, parseRange, scanBodyFatPct, scanSplitText, shortDate } from "./view";

describe("scanBodyFatPct", () => {
  it("is fat over weight to one decimal, null with a missing number", () => {
    expect(scanBodyFatPct({ weightLb: 144.6, fatMassLb: 23.6 })).toBe(16.3);
    expect(scanBodyFatPct({ weightLb: null, fatMassLb: 23.6 })).toBeNull();
    expect(scanBodyFatPct({ weightLb: 144.6, fatMassLb: null })).toBeNull();
  });
});

const scan = (scannedOn: string) => ({ scannedOn, weightLb: 150, leanMassLb: 120, fatMassLb: 30 });
const delta = (leanLb: number | null, fatLb: number | null, leanSharePct: number | null): ScanDelta => ({
  from: scan("2026-10-03"),
  to: scan("2026-12-01"),
  weightLb: 4,
  leanLb,
  fatLb,
  leanSharePct,
});

describe("parseRange", () => {
  it("accepts known ranges", () => {
    expect(parseRange("2w")).toBe("2w");
    expect(parseRange("2m")).toBe("2m");
    expect(parseRange(["4w"])).toBe("4w");
  });
  it("defaults to 4w", () => {
    expect(parseRange("x")).toBe("4w");
    expect(parseRange(undefined)).toBe("4w");
  });
});

describe("minSec", () => {
  it("formats seconds as minutes and seconds", () => expect(minSec(754)).toBe("12:34"));
  it("pads single-digit seconds", () => expect(minSec(605)).toBe("10:05"));
});

describe("paceLabel", () => {
  it("formats swim pace", () => expect(paceLabel(95, "100 yd")).toBe("1:35 /100 yd"));
  it("formats run pace", () => expect(paceLabel(3600 / 7, "mi")).toBe("8:34 /mi"));
  it("carries rounding into minutes", () => expect(paceLabel(119.6, "mi")).toBe("2:00 /mi"));
});

describe("gainLine", () => {
  it("shows gained of goal", () =>
    expect(gainLine({ startLb: 150, currentLb: 154.2, gainedLb: 4.2, goalLb: 15, countsFrom: "2026-10-26" })).toBe("+4.2 of 15 lb"));
  it("asks for a weigh-in when there is no current weight", () =>
    expect(gainLine({ startLb: 150, currentLb: null, gainedLb: null, goalLb: 15, countsFrom: "2026-10-26" })).toBe("Log your weight to start tracking"));
  it("says the gain counts from the first weigh-in since the season start when there is no start yet", () =>
    expect(gainLine({ startLb: null, currentLb: 154, gainedLb: null, goalLb: 15, countsFrom: "2026-10-26" })).toBe(
      "Starts with your first weigh-in from Oct 26, or set a gain start weight in Settings",
    ));
  it("shows a loss with a minus sign", () =>
    expect(gainLine({ startLb: 150, currentLb: 149, gainedLb: -1, goalLb: 15, countsFrom: "2026-10-26" })).toBe("-1.0 of 15 lb"));
});

describe("scanSplitText", () => {
  it("handles a single scan", () => expect(scanSplitText(null, 1)).toBe("One scan so far. Rescan to see lean vs fat."));
  it("says so when every scan predates the season start", () =>
    expect(scanSplitText(null, 2)).toBe("Your scans are all from before the season started. Rescan to see lean vs fat."));
  it("shows the lean share", () =>
    expect(scanSplitText(delta(3, 1, 75), 2)).toBe(
      "Since Oct 3: lean +3.0 lb, fat +1.0 lb (75% lean). Single scans vary; the trend across several scans matters more.",
    ));
  it("omits the share when it is null", () =>
    expect(scanSplitText(delta(3, -1, null), 2)).toBe(
      "Since Oct 3: lean +3.0 lb, fat -1.0 lb. Single scans vary; the trend across several scans matters more.",
    ));
});

describe("shortDate", () => {
  it("formats without shifting the day", () => expect(shortDate("2026-10-03")).toBe("Oct 3"));
});

describe("liftChart", () => {
  // Invented weeks.
  const week = (weekStart: string, volumeLb: number | null, totalReps: number, sets = 3) => ({ weekStart, sets, volumeLb, totalReps });
  it("plots weight moved for a weighted lift and describes the latest week", () => {
    const c = liftChart({ name: "Leg Press", weekly: [week("2026-11-02", 7400, 30), week("2026-11-09", 8100, 30)] });
    expect(c.unit).toBe("lb");
    expect(c.points).toEqual([{ date: "2026-11-02", value: 7400 }, { date: "2026-11-09", value: 8100 }]);
    expect(c.text).toBe("Leg Press: 8,100 lb moved over 3 sets");
  });
  it("plots total reps for bodyweight work", () => {
    const c = liftChart({ name: "Dead Bug", weekly: [week("2026-11-09", null, 24, 2)] });
    expect(c.unit).toBe("reps");
    expect(c.points).toEqual([{ date: "2026-11-09", value: 24 }]);
    expect(c.text).toBe("Dead Bug: 24 reps over 2 sets");
  });
});
