import { and, desc, gte, isNotNull, lte, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { metricReadings, weightEntries } from "@/db/schema";
import { localDate } from "./dates";

export type WeightTrend = {
  latest: { date: string; lb: number; loggedAt: Date } | null;
  avg7: number | null;
  avg7Prev: number | null;
};

/** YYYY-MM-DD shifted by `days` calendar days. */
function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const avg1 = (xs: number[]): number | null =>
  xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null;

/** One weigh-in per local date; a later one that day replaces the earlier. */
export async function upsertWeight(db: Db, at: Date, tz: string, weightLb: number): Promise<void> {
  await db
    .insert(weightEntries)
    .values({ localDate: localDate(at, tz), weightLb, loggedAt: at })
    .onConflictDoUpdate({
      target: weightEntries.localDate,
      set: { weightLb, loggedAt: at },
    });
}

/**
 * Latest weigh-in overall, plus the mean of local dates [today-6, today] and
 * [today-13, today-7], each rounded to 0.1 lb.
 */
export async function getWeightTrend(db: Db, now: Date, tz: string): Promise<WeightTrend> {
  const today = localDate(now, tz);
  const [latest] = await db
    .select()
    .from(weightEntries)
    .where(lte(weightEntries.localDate, today))
    .orderBy(desc(weightEntries.localDate))
    .limit(1);
  const rows = await db
    .select()
    .from(weightEntries)
    .where(and(gte(weightEntries.localDate, addDays(today, -13)), lte(weightEntries.localDate, today)));
  const cut = addDays(today, -6);
  return {
    latest: latest ? { date: latest.localDate, lb: latest.weightLb, loggedAt: latest.loggedAt } : null,
    avg7: avg1(rows.filter((r) => r.localDate >= cut).map((r) => r.weightLb)),
    avg7Prev: avg1(rows.filter((r) => r.localDate < cut).map((r) => r.weightLb)),
  };
}

export type MetricReading = { value: number; date: string };

/**
 * Save VO2 max and/or WHOOP Age for the day they were read. A metric left out keeps its stored
 * value, so the two can be entered on different days, or the same day, without touching each other.
 */
export async function upsertReading(
  db: Db,
  localDateStr: string,
  input: { vo2max?: number | null; whoopAge?: number | null },
): Promise<void> {
  const vo2max = input.vo2max ?? null;
  const whoopAge = input.whoopAge ?? null;
  await db
    .insert(metricReadings)
    .values({ localDate: localDateStr, vo2max, whoopAge })
    .onConflictDoUpdate({
      target: metricReadings.localDate,
      set: {
        vo2max: sql`coalesce(excluded.vo2max, ${metricReadings.vo2max})`,
        whoopAge: sql`coalesce(excluded.whoop_age, ${metricReadings.whoopAge})`,
        updatedAt: sql`now()`,
      },
    });
}

/** Each metric's most recent reading on or before `today`, with the day it was read. */
export async function latestReadings(
  db: Db,
  today: string,
): Promise<{ vo2max: MetricReading | null; whoopAge: MetricReading | null }> {
  const latest = async (col: typeof metricReadings.vo2max | typeof metricReadings.whoopAge) => {
    const [row] = await db
      .select({ value: col, date: metricReadings.localDate })
      .from(metricReadings)
      .where(and(lte(metricReadings.localDate, today), isNotNull(col)))
      .orderBy(desc(metricReadings.localDate))
      .limit(1);
    return row && row.value !== null ? { value: row.value, date: row.date } : null;
  };
  const [vo2max, whoopAge] = await Promise.all([latest(metricReadings.vo2max), latest(metricReadings.whoopAge)]);
  return { vo2max, whoopAge };
}
