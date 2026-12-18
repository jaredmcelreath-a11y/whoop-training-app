import { describe, expect, it } from "vitest";
import { normalizeOuraDay, normalizeOuraWorkout, ouraCycleId, type OuraSleep } from "./normalize";

const TZ = "America/Chicago";
const LATER = new Date("2027-01-10T00:00:00Z");

// Made-up values throughout.
const longSleep: OuraSleep = {
  id: "s-long",
  day: "2026-12-17",
  type: "long_sleep",
  bedtime_start: "2026-12-16T22:40:00-06:00",
  bedtime_end: "2026-12-17T06:40:00-06:00",
  total_sleep_duration: 25_200,
  light_sleep_duration: 12_600,
  deep_sleep_duration: 5_400,
  rem_sleep_duration: 7_200,
  awake_time: 3_600,
  efficiency: 88,
  average_breath: 14.5,
  average_hrv: 61,
  lowest_heart_rate: 52,
};
const nap: OuraSleep = {
  ...longSleep,
  id: "s-nap",
  type: "late_nap",
  bedtime_start: "2026-12-17T14:00:00-06:00",
  bedtime_end: "2026-12-17T14:30:00-06:00",
  total_sleep_duration: 1_500,
};

describe("ouraCycleId", () => {
  it("is the day as a number", () => {
    expect(ouraCycleId("2026-12-17")).toBe(20261217);
  });
});

describe("normalizeOuraDay", () => {
  const full = {
    day: "2026-12-17",
    readiness: { id: "r1", score: 74 },
    dailySleep: { score: 81 },
    sleeps: [nap, longSleep],
    activity: { total_calories: 2100 },
  };

  it("maps a full day into a cycle, a recovery and its sleeps", () => {
    const r = normalizeOuraDay(full, TZ, LATER);
    expect(r.cycle).toMatchObject({
      id: 20261217,
      start: new Date("2026-12-17T06:00:00Z"),
      end: new Date("2026-12-18T06:00:00Z"),
      timezoneOffset: "-06:00",
      scoreState: "SCORED",
      kcal: 2100,
      strain: null,
      avgHr: null,
      maxHr: null,
    });
    expect(r.cycle.kilojoule).toBeCloseTo(2100 * 4.184, 6);
    expect(r.recovery).toEqual({
      cycleId: 20261217,
      sleepId: "s-long",
      scoreState: "SCORED",
      recoveryScore: 74,
      rhr: 52,
      hrvRmssdMs: 61,
      spo2Pct: null,
      skinTempC: null,
      userCalibrating: false,
    });
    const main = r.sleeps.find((s) => s.id === "s-long")!;
    expect(main).toMatchObject({
      cycleId: 20261217,
      start: new Date("2026-12-17T04:40:00Z"),
      end: new Date("2026-12-17T12:40:00Z"),
      timezoneOffset: "-06:00",
      nap: false,
      scoreState: "SCORED",
      asleepMin: 420,
      lightMin: 210,
      swsMin: 90,
      remMin: 120,
      awakeMin: 60,
      performancePct: 81,
      efficiencyPct: 88,
      respiratoryRate: 14.5,
      consistencyPct: null,
      needBaselineMin: null,
      needDebtMin: null,
      needStrainMin: null,
      needNapMin: null,
    });
    expect(r.sleeps.find((s) => s.id === "s-nap")).toMatchObject({ nap: true, cycleId: null, performancePct: null });
  });

  it("uses each day's own offset across daylight saving", () => {
    const r = normalizeOuraDay({ ...full, day: "2026-11-01", sleeps: [] }, TZ, LATER);
    expect(r.cycle.start).toEqual(new Date("2026-11-01T05:00:00Z"));
    expect(r.cycle.end).toEqual(new Date("2026-11-02T06:00:00Z"));
    expect(r.cycle.timezoneOffset).toBe("-05:00");
  });

  it("leaves today's cycle open", () => {
    const r = normalizeOuraDay(full, TZ, new Date("2026-12-17T20:00:00Z"));
    expect(r.cycle.end).toBeNull();
  });

  it("links readiness without a stored sleep to a placeholder sleep id", () => {
    const r = normalizeOuraDay({ ...full, sleeps: [] }, TZ, LATER);
    expect(r.recovery).toMatchObject({ sleepId: "oura-none-2026-12-17", hrvRmssdMs: null, rhr: null, recoveryScore: 74 });
  });

  it("a readiness with no score is pending", () => {
    const r = normalizeOuraDay({ ...full, readiness: { id: "r1", score: null } }, TZ, LATER);
    expect(r.recovery).toMatchObject({ scoreState: "PENDING_SCORE", recoveryScore: null });
  });

  it("no readiness: no recovery, the cycle still exists", () => {
    const r = normalizeOuraDay({ ...full, readiness: null }, TZ, LATER);
    expect(r.recovery).toBeNull();
    expect(r.cycle.id).toBe(20261217);
  });
});

describe("normalizeOuraWorkout", () => {
  it("maps a workout", () => {
    const w = normalizeOuraWorkout({
      id: "w1",
      activity: "walking",
      calories: 180,
      day: "2026-12-17",
      distance: 2400,
      start_datetime: "2026-12-17T17:00:00-06:00",
      end_datetime: "2026-12-17T17:35:00-06:00",
      intensity: "moderate",
      label: null,
      source: "autodetected",
    });
    expect(w).toMatchObject({
      id: "w1",
      start: new Date("2026-12-17T23:00:00Z"),
      end: new Date("2026-12-17T23:35:00Z"),
      timezoneOffset: "-06:00",
      sportName: "walking",
      sportId: null,
      scoreState: "SCORED",
      kcal: 180,
      distanceM: 2400,
      strain: null,
      avgHr: null,
      maxHr: null,
      altitudeGainM: null,
      zoneMs: null,
    });
    expect(w.kilojoule).toBeCloseTo(180 * 4.184, 6);
  });
});
