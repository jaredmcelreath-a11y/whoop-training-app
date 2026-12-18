/**
 * Oura → the app's tables. Oura is day-based, so each owner-local day becomes one cycles row
 * (id YYYYMMDD, local midnight to midnight) with that day's readiness in recoveries, linked to
 * the day's main sleep. Pure: no DB. Durations arrive in seconds.
 */
import type { cycles, recoveries, sleeps, workouts } from "@/db/schema";
import { addDays, toZonedLocal, zonedLocalToUtc } from "@/lib/log/dates";

export type OuraSleep = {
  id: string;
  day: string;
  type: string; // "long_sleep" | "sleep" | "late_nap" | "rest"
  bedtime_start: string;
  bedtime_end: string;
  total_sleep_duration: number | null;
  light_sleep_duration: number | null;
  deep_sleep_duration: number | null;
  rem_sleep_duration: number | null;
  awake_time: number | null;
  efficiency: number | null;
  average_breath: number | null;
  average_hrv: number | null;
  lowest_heart_rate: number | null;
};

export type OuraWorkout = {
  id: string;
  activity: string | null;
  calories: number | null;
  day: string;
  distance: number | null;
  start_datetime: string;
  end_datetime: string;
  intensity: string | null;
  label: string | null;
  source: string | null;
};

export type OuraDayInput = {
  day: string;
  readiness: { id: string; score: number | null } | null;
  dailySleep: { score: number | null } | null;
  sleeps: OuraSleep[];
  activity: { total_calories: number | null } | null;
};

const KJ_PER_KCAL = 4.184;
const SCORED = "SCORED";
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const minutes = (s: unknown): number | null => (num(s) === null ? null : (s as number) / 60);

export function ouraCycleId(day: string): number {
  return Number(day.replaceAll("-", ""));
}

/** "±HH:MM" from an ISO timestamp's own offset ("Z" → "+00:00"). */
function offsetOf(iso: string): string {
  const m = /([+-]\d{2}:\d{2}|Z)$/.exec(iso);
  return !m || m[1] === "Z" ? "+00:00" : m[1];
}

/** `tz`'s offset at `at`, as "±HH:MM". */
function zoneOffset(at: Date, tz: string): string {
  const wall = Date.parse(`${toZonedLocal(at, tz)}:00Z`);
  const mins = Math.round((wall - at.getTime()) / 60_000);
  const sign = mins < 0 ? "-" : "+";
  const a = Math.abs(mins);
  return `${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

const midnight = (day: string, tz: string) => new Date(zonedLocalToUtc(`${day}T00:00`, tz));

/** The night's main sleep: the longest long_sleep. */
function mainSleep(list: OuraSleep[]): OuraSleep | null {
  let best: OuraSleep | null = null;
  for (const s of list) {
    if (s.type !== "long_sleep") continue;
    if (!best || (num(s.total_sleep_duration) ?? 0) > (num(best.total_sleep_duration) ?? 0)) best = s;
  }
  return best;
}

export function normalizeOuraDay(
  d: OuraDayInput,
  tz: string,
  now: Date,
): {
  cycle: typeof cycles.$inferInsert;
  recovery: typeof recoveries.$inferInsert | null;
  sleeps: (typeof sleeps.$inferInsert)[];
} {
  const id = ouraCycleId(d.day);
  const start = midnight(d.day, tz);
  const next = midnight(addDays(d.day, 1), tz);
  const kcal = num(d.activity?.total_calories);
  const cycle = {
    id,
    start,
    end: next.getTime() > now.getTime() ? null : next,
    timezoneOffset: zoneOffset(start, tz),
    scoreState: SCORED,
    strain: null,
    kilojoule: kcal === null ? null : kcal * KJ_PER_KCAL,
    kcal,
    avgHr: null,
    maxHr: null,
  };

  const main = mainSleep(d.sleeps);
  const sleepRows = d.sleeps.map((s) => {
    const isMain = s === main;
    return {
      id: s.id,
      cycleId: isMain ? id : null,
      start: new Date(s.bedtime_start),
      end: new Date(s.bedtime_end),
      timezoneOffset: offsetOf(s.bedtime_start),
      nap: !isMain,
      scoreState: SCORED,
      asleepMin: minutes(s.total_sleep_duration),
      lightMin: minutes(s.light_sleep_duration),
      swsMin: minutes(s.deep_sleep_duration),
      remMin: minutes(s.rem_sleep_duration),
      awakeMin: minutes(s.awake_time),
      performancePct: isMain ? num(d.dailySleep?.score) : null,
      consistencyPct: null,
      efficiencyPct: num(s.efficiency),
      respiratoryRate: num(s.average_breath),
      needBaselineMin: null,
      needDebtMin: null,
      needStrainMin: null,
      needNapMin: null,
    };
  });

  const score = num(d.readiness?.score);
  const recovery = d.readiness
    ? {
        cycleId: id,
        sleepId: main ? main.id : `oura-none-${d.day}`,
        scoreState: score === null ? "PENDING_SCORE" : SCORED,
        recoveryScore: score,
        rhr: num(main?.lowest_heart_rate),
        hrvRmssdMs: num(main?.average_hrv),
        spo2Pct: null,
        skinTempC: null,
        userCalibrating: false,
      }
    : null;

  return { cycle, recovery, sleeps: sleepRows };
}

export function normalizeOuraWorkout(w: OuraWorkout): typeof workouts.$inferInsert {
  const kcal = num(w.calories);
  return {
    id: w.id,
    start: new Date(w.start_datetime),
    end: new Date(w.end_datetime),
    timezoneOffset: offsetOf(w.start_datetime),
    sportName: w.activity ?? null,
    sportId: null,
    scoreState: SCORED,
    strain: null,
    avgHr: null,
    maxHr: null,
    kilojoule: kcal === null ? null : kcal * KJ_PER_KCAL,
    kcal,
    distanceM: num(w.distance),
    altitudeGainM: null,
    zoneMs: null,
  };
}
