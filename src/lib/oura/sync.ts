import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { cycles, recoveries, sleeps, syncState, whoopRaw, workouts } from "@/db/schema";
import { addDays, localDate, zonedLocalToUtc } from "@/lib/log/dates";
import { relinkRecent } from "@/lib/log/link-whoop";
import { OuraRateLimited, ouraGet, ouraListAll } from "./client";
import { OuraReconnectRequired } from "./tokens";
import { normalizeOuraDay, normalizeOuraWorkout, type OuraSleep, type OuraWorkout } from "./normalize";

export const OURA_SYNC_KEY = "oura";
/** History pulled on first connect: enough for the HRV baseline and the calorie estimate. */
export const OURA_BACKFILL_DAYS = 90;
/** Oura revises recent days, so each sync re-reads this many days before the last one. */
export const OURA_LOOKBACK_DAYS = 2;

export type OuraSyncCounts = { days: number; recoveries: number; sleeps: number; workouts: number };

type Readiness = { id: string; day: string; score: number | null };
type DailySleep = { id: string; day: string; score: number | null };
type Activity = { id: string; day: string; total_calories: number | null };
type RawResource = typeof whoopRaw.$inferInsert.resource;

/**
 * Workouts and personal info are extras: if Oura refuses them (a scope unticked at consent),
 * log and go on so readiness and sleep still sync. Rate limits and reconnects still stop the sync.
 */
async function optional<T>(what: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof OuraRateLimited || err instanceof OuraReconnectRequired) throw err;
    console.error(`Oura ${what} unavailable; syncing without it`, err);
    return null;
  }
}

async function upsertRaw(db: Db, resource: RawResource, id: string, payload: unknown) {
  const fetchedAt = new Date();
  await db
    .insert(whoopRaw)
    .values({ resource, id, payload, fetchedAt })
    .onConflictDoUpdate({ target: [whoopRaw.resource, whoopRaw.id], set: { payload, fetchedAt } });
}

/** Overwrite every column except the primary key on conflict. */
function setAll(row: Record<string, unknown>, pk: string) {
  const set: Record<string, unknown> = {};
  for (const key of Object.keys(row)) if (key !== pk) set[key] = row[key];
  return set;
}

/**
 * Pulls [startDay, endDay] from Oura and upserts it: one cycle per day, its readiness, its
 * sleeps, and workouts. Height and weight go to whoop_raw body/current, where the calorie
 * estimate reads them.
 */
export async function syncOuraDays(
  db: Db,
  startDay: string,
  endDay: string,
  tz: string,
  now: Date = new Date(),
): Promise<OuraSyncCounts> {
  const [rs, ds, ss, as, ws] = await Promise.all([
    ouraListAll<Readiness>(db, "daily_readiness", startDay, endDay),
    ouraListAll<DailySleep>(db, "daily_sleep", startDay, endDay),
    ouraListAll<OuraSleep>(db, "sleep", startDay, endDay),
    ouraListAll<Activity>(db, "daily_activity", startDay, endDay),
    optional("workouts", () => ouraListAll<OuraWorkout>(db, "workout", startDay, endDay)).then((w) => w ?? []),
  ]);

  for (const p of rs) await upsertRaw(db, "oura_readiness", p.id, p);
  for (const p of ds) await upsertRaw(db, "oura_daily_sleep", p.id, p);
  for (const p of ss) await upsertRaw(db, "oura_sleep", p.id, p);
  for (const p of as) await upsertRaw(db, "oura_activity", p.id, p);
  for (const p of ws) await upsertRaw(db, "oura_workout", p.id, p);

  const days = [...new Set([...rs, ...ds, ...ss, ...as].map((x) => x.day))].sort();
  let recCount = 0;
  let sleepCount = 0;
  for (const day of days) {
    const r = rs.find((x) => x.day === day) ?? null;
    const d = ds.find((x) => x.day === day) ?? null;
    const a = as.find((x) => x.day === day) ?? null;
    const out = normalizeOuraDay(
      {
        day,
        readiness: r ? { id: r.id, score: r.score } : null,
        dailySleep: d ? { score: d.score } : null,
        sleeps: ss.filter((x) => x.day === day),
        activity: a ? { total_calories: a.total_calories } : null,
      },
      tz,
      now,
    );
    await db.insert(cycles).values(out.cycle).onConflictDoUpdate({ target: cycles.id, set: setAll(out.cycle, "id") });
    if (out.recovery) {
      // One recovery per cycle: a later sync with the night's sleep replaces the placeholder.
      await db
        .insert(recoveries)
        .values(out.recovery)
        .onConflictDoUpdate({ target: recoveries.cycleId, set: setAll(out.recovery, "cycleId") });
      recCount++;
    }
    for (const row of out.sleeps) {
      await db.insert(sleeps).values(row).onConflictDoUpdate({ target: sleeps.id, set: setAll(row, "id") });
      sleepCount++;
    }
  }
  for (const w of ws) {
    const row = normalizeOuraWorkout(w);
    await db.insert(workouts).values(row).onConflictDoUpdate({ target: workouts.id, set: setAll(row, "id") });
  }

  const info = await optional("personal info", () =>
    ouraGet<{ height?: unknown; weight?: unknown }>(db, "/usercollection/personal_info"),
  );
  if (info) {
    await upsertRaw(db, "body", "current", { height_meter: info.height ?? null, weight_kilogram: info.weight ?? null });
  }

  try {
    await relinkRecent(db, new Date(zonedLocalToUtc(`${startDay}T00:00`, tz)));
  } catch (err) {
    console.error("relinkRecent failed", err);
  }
  return { days: days.length, recoveries: recCount, sleeps: sleepCount, workouts: ws.length };
}

/**
 * The recent window: OURA_BACKFILL_DAYS on the first sync, else from OURA_LOOKBACK_DAYS before
 * the last sync's day. Through tomorrow, so today's records are included however Oura bounds
 * end_date. Records the sync time.
 */
export async function syncOuraRecent(db: Db, tz: string, now: () => Date = () => new Date()): Promise<OuraSyncCounts> {
  const at = now();
  const today = localDate(at, tz);
  const [row] = await db.select().from(syncState).where(eq(syncState.key, OURA_SYNC_KEY));
  const start = row
    ? addDays(localDate(row.lastSyncedAt, tz), -OURA_LOOKBACK_DAYS)
    : addDays(today, -OURA_BACKFILL_DAYS);
  const counts = await syncOuraDays(db, start, addDays(today, 1), tz, at);
  await db
    .insert(syncState)
    .values({ key: OURA_SYNC_KEY, lastSyncedAt: at })
    .onConflictDoUpdate({ target: syncState.key, set: { lastSyncedAt: at } });
  return counts;
}
