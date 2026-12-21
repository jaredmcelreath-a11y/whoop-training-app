/**
 * Plan service: wires the pure engine to the database. It generates and stores each week,
 * regenerates future weeks after a settings change, adapts a day at read time (never persisted
 * onto planned_sessions), logs which rules fired, and marks sessions done from logs and WHOOP.
 *
 * Invariants:
 * - Past and completed rows are never rewritten. Every write is one statement (no transactions).
 * - Each stored session carries its week's phase in details.week ({ index, phase, recovery,
 *   gainPhase }), so a past week's phase is never recomputed from a newer calendar.
 */
import { cache } from "react";
import { and, asc, eq, gte, inArray, isNull, like, lt, lte, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { notDismissed } from "@/lib/log/dismissed";
import { cardioEntries, cycles, exercises, plannedSessions, recommendationLog, strengthSessions, workouts } from "@/db/schema";
import { adapt, applyPainHold, NOT_ENOUGH_DATA, type AdaptedSession } from "@/lib/engine/adapt";
import { readiness, type Readiness } from "@/lib/engine/readiness";
import { RULES } from "@/lib/engine/rules/catalog";
import { dayType, strainTarget, type DayType, type StrainTarget } from "@/lib/engine/strain-target";
import { buildProgress, runFocusWeek, seasonCalendar, weeklyTargets, type SeasonCalendar, type WeeklyTargets } from "@/lib/engine/season";
import { corePrescription, PLYO, prescribe, suggestLoad, TEMPLATES, type History, type Prescription, type TemplateItem } from "@/lib/engine/strength";
import { buildWeek, type PlannedSessionDraft, type StrengthTemplate } from "@/lib/engine/week";
import { buildFitnessWeek, fitnessCardioMin, type FitnessCardioKind } from "@/lib/engine/week-fitness";
import { addDays, localDate, noonOf, weekStart as weekStartOf, zonedLocalToUtc } from "@/lib/log/dates";
import { PLAN_SPORTS, type LinkKind } from "@/lib/log/link-whoop";
import { NO_PLAN, ensureExercisesByName, exerciseIncrements, lastTime, startOrResumeSession } from "@/lib/log/strength";
import {
  loadDayInputs,
  loadWeekHistory,
  localDateAtOffset,
  longestRunMi,
  longestRunMin,
  longestNonstopSwimMin,
  longestSwimMin,
  overlapsLogged,
  whoopSports,
  type Span,
} from "./inputs";
import { getWearable } from "@/lib/wearable";
import { CORE_LADDERS } from "@/lib/engine/core-ladder";
import { getPlanSettings, type PlanSettings } from "./settings";

const DAYS_PER_WEEK = 7;
const MS_PER_DAY = 86_400_000;
const LINK_KINDS: LinkKind[] = ["swim", "bike", "run", "strength"];
/** Fitness plan kinds that a cardio entry (walks, Stairmaster) or a wearable workout completes. */
type PlanKind = keyof typeof PLAN_SPORTS;
const PLAN_KINDS = Object.keys(PLAN_SPORTS) as PlanKind[];
type CompleteKind = LinkKind | PlanKind;
const isPlanKind = (k: string): k is PlanKind => (PLAN_KINDS as string[]).includes(k);
const FITNESS_CARDIO: FitnessCardioKind[] = ["incline_walk", "stairmaster"];
const LIFT_KINDS = new Set(["strength", "lower_leg", "core"]);
const STRENGTH_REF = "strength:";
const WHOOP_REF = "whoop:";
const whoopChecked = (s: { completedRef: string | null }) => s.completedRef?.startsWith(WHOOP_REF) ?? false;
const ENDURANCE_KINDS = ["swim", "bike", "run"] as const;
type EnduranceKind = (typeof ENDURANCE_KINDS)[number];
const isEndurance = (k: string): k is EnduranceKind => (ENDURANCE_KINDS as readonly string[]).includes(k);
const PLYO_NAMES = new Set(PLYO.map((p) => p.exercise));

type Row = typeof plannedSessions.$inferSelect;
type Insert = typeof plannedSessions.$inferInsert;
export type WeekMeta = { index: number; phase: string; recovery: boolean; gainPhase: boolean };
export type DaySession = AdaptedSession & {
  id: string;
  status: Row["status"];
  completedRef: string | null;
  completedManual: boolean;
  /** The stored session, present only when adaptation changed it. */
  before?: AdaptedSnapshot;
};

/** A session as adapted on its day, stored on its recommendation_log rows for the before/now view. */
export type AdaptedSnapshot = Pick<PlannedSessionDraft, "kind" | "title" | "durationMin" | "intensity">;

export const snapshotOf = (s: AdaptedSnapshot): AdaptedSnapshot => ({
  kind: s.kind,
  title: s.title,
  durationMin: s.durationMin,
  intensity: s.intensity,
});

const weekEnd = (ws: string) => addDays(ws, DAYS_PER_WEEK - 1);
const isLong = (r: { details?: unknown }) => (r.details as { long?: boolean } | undefined)?.long === true;

function toDraft(r: Row): PlannedSessionDraft {
  return {
    localDate: r.localDate,
    slot: r.slot,
    kind: r.kind,
    title: r.title,
    durationMin: r.durationMin,
    intensity: r.intensity,
    details: r.details as Record<string, unknown>,
    ruleIds: r.ruleIds,
  };
}

function rowsOfWeek(db: Db, ws: string) {
  return db
    .select()
    .from(plannedSessions)
    .where(and(gte(plannedSessions.localDate, ws), lte(plannedSessions.localDate, weekEnd(ws))))
    .orderBy(asc(plannedSessions.localDate), asc(plannedSessions.slot));
}

/** last-time history for every exercise in `items`, keyed by exercise name. */
async function strengthHistory(db: Db, items: TemplateItem[]): Promise<Map<string, History>> {
  // A core ladder slot needs every rung's history to tell which rung is current.
  const names = [...new Set(items.flatMap((i) => (i.ladder ? CORE_LADDERS[i.ladder].map((r) => r.exercise) : [i.exercise])))];
  const rows = await db.select({ id: exercises.id, name: exercises.name }).from(exercises).where(inArray(exercises.name, names));
  const map = new Map<string, History>();
  for (const r of rows) map.set(r.name, await lastTime(db, r.id));
  return map;
}

/** Template items for a stored session, or null when it has no prescription. */
function itemsFor(d: PlannedSessionDraft): TemplateItem[] | null {
  if (d.kind === "strength") {
    const t = d.details.template as StrengthTemplate;
    return t === "lower" ? [...TEMPLATES.lower, ...PLYO] : TEMPLATES[t];
  }
  if (d.kind === "lower_leg") return TEMPLATES.lowerLeg;
  if (d.kind === "core") return TEMPLATES.core;
  return null;
}

/**
 * The week's targets less the minutes already on its kept rows, so kept + new never exceeds
 * either the week's endurance total or any sport's own target. Each sport keeps
 * max(0, target − kept); the endurance left is max(0, enduranceMin − all kept endurance), and
 * when the sports' remainders add up to more than that, all three are scaled down in proportion
 * (floored). Scaling only lowers a remainder, so run stays within its own cap. enduranceMin is
 * the sum after scaling. Kept rows count at their planned duration whatever their status, so a
 * partial rebuild can only under-plan the week.
 */
export function remainingTargets(targets: WeeklyTargets, kept: Pick<Row, "kind" | "durationMin">[]): WeeklyTargets {
  const used: Record<EnduranceKind, number> = { swim: 0, bike: 0, run: 0 };
  for (const r of kept) if (isEndurance(r.kind)) used[r.kind] += r.durationMin;
  const enduranceLeft = Math.max(0, targets.enduranceMin - (used.swim + used.bike + used.run));
  let runMin = Math.max(0, targets.runMin - used.run);
  let swimMin = Math.max(0, targets.swimMin - used.swim);
  let bikeMin = Math.max(0, targets.bikeMin - used.bike);
  const total = runMin + swimMin + bikeMin;
  if (total > enduranceLeft) {
    const k = enduranceLeft / total;
    runMin = Math.floor(runMin * k);
    swimMin = Math.floor(swimMin * k);
    bikeMin = Math.floor(bikeMin * k);
  }
  return { enduranceMin: runMin + swimMin + bikeMin, runMin, swimMin, bikeMin };
}

/** A week's whole targets from its history, before any kept rows are subtracted. */
async function fullTargets(db: Db, cal: SeasonCalendar, index: number, settings: PlanSettings, today: string, tz: string): Promise<WeeklyTargets> {
  const history = await loadWeekHistory(db, cal, index, today, tz);
  const runFocus = runFocusWeek(settings, cal.weeks[index].weekStart);
  return weeklyTargets(cal, index, history, { jointStatus: settings.jointStatus, runFocus });
}

/** True when kept + new rows stay within every sport's target and the endurance total. */
function withinTargets(t: WeeklyTargets, rows: Pick<Row, "kind" | "durationMin">[]): boolean {
  const used: Record<EnduranceKind, number> = { swim: 0, bike: 0, run: 0 };
  for (const r of rows) if (isEndurance(r.kind)) used[r.kind] += r.durationMin;
  return used.run <= t.runMin && used.swim <= t.swimMin && used.bike <= t.bikeMin && used.run + used.swim + used.bike <= t.enduranceMin;
}

/**
 * How many weeks after the next upcoming long run (on or after today) the week starting `ws` has
 * its long run; 0 for that one and for any earlier week.
 */
export function longRunWeeksAhead(ws: string, longRunDow: number, today: string): number {
  const thisWeek = weekStartOf(today);
  const first = addDays(thisWeek, longRunDow) >= today ? thisWeek : addDays(thisWeek, 7);
  const days = (Date.parse(`${ws}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000;
  return Math.max(0, Math.round(days / 7));
}

/**
 * One week's rows from the engine under `settings`, or [] when the week is outside the season.
 * History, targets, the single-run cap and strength prescriptions are read at generation time.
 * With `kept` rows (a partial rebuild), the targets are first reduced by their minutes
 * (remainingTargets); the caller keeps only the new rows on the days it is filling.
 */
async function generateWeek(
  db: Db,
  ws: string,
  settings: PlanSettings,
  cal: SeasonCalendar,
  today: string,
  tz: string,
  now: Date,
  kept: Row[] = [],
): Promise<Insert[]> {
  const week = cal.weeks.find((w) => w.weekStart === ws);
  if (!week) return [];
  const full = await fullTargets(db, cal, week.index, settings, today, tz);
  const targets = kept.length ? remainingTargets(full, kept) : full;
  // Ruling 6: the lookback ends the day before the week, or today for a future week.
  const lookbackEnd = addDays(ws, -1) < today ? addDays(ws, -1) : today;
  const runFocus = runFocusWeek(settings, ws);
  // season.runFocus: race week is never a recovery week; the week after the race is one.
  const recovery = runFocus?.weeksBefore === 0 ? false : week.recovery || (runFocus?.postRace ?? false);
  const drafts = buildWeek({
    weekStart: ws,
    weekIndex: week.index,
    phase: week.phase,
    recovery,
    runFocus,
    targets,
    settings,
    longestRunMinLastLookback: await longestRunMin(db, lookbackEnd, tz),
    longestSwimMinLastLookback: await longestSwimMin(db, lookbackEnd, tz),
    // A nonstop swim measures what the owner can do now, so it counts through today.
    longestNonstopSwimMin: await longestNonstopSwimMin(db, today),
    // season.runFocus: the long run's miles build from the longest run through today.
    ...(runFocus ? { longestRunMiRecent: await longestRunMi(db, today, tz), longRunWeeksAhead: longRunWeeksAhead(ws, settings.longRunDow, today) } : {}),
    buildProgress: buildProgress(cal, week.index),
  });

  const allItems = drafts.flatMap((d) => itemsFor(d) ?? []);
  const hist = allItems.length ? await strengthHistory(db, allItems) : new Map<string, History>();
  const increments = allItems.length ? await exerciseIncrements(db) : new Map<string, number>();
  const taper = week.phase === "taper" || week.phase === "race";
  const meta: WeekMeta = { index: week.index, phase: week.phase, recovery, gainPhase: week.gainPhase };
  return drafts.map((d) => {
    const items = itemsFor(d);
    const details: Record<string, unknown> = { ...d.details, week: meta };
    if (items) {
      // season.runFocus: the Lower day uses recovery-week sets in the last weeks before the race.
      const lighter = runFocus?.lighterLower === true && d.details.template === "lower";
      details.prescription = prescribe(items, hist, {
        recoveryWeek: recovery || lighter,
        taper,
        jointStatus: settings.jointStatus,
      }, increments);
    }
    // generated_at is the caller's clock, so provisional-week checks never depend on the DB clock.
    return { ...d, details, weekStart: ws, generatedAt: now };
  });
}

/**
 * A fitness plan's week (plan_kind = 'fitness'): buildFitnessWeek with this week's cardio minutes
 * (fitness.cardio, from her stored sessions before the week and today) and strength
 * prescriptions. No season calendar: weeks run on from the week of seasonStart, with no phases,
 * recovery weeks or taper. [] for a week before that.
 */
async function generateFitnessWeek(db: Db, ws: string, settings: PlanSettings, today: string, now: Date): Promise<Insert[]> {
  const first = weekStartOf(settings.seasonStart);
  if (ws < first) return [];
  const before = ws < today ? ws : today;
  const cardioMin = {} as Record<FitnessCardioKind, number>;
  for (const kind of FITNESS_CARDIO) {
    const past = await db
      .select({ localDate: plannedSessions.localDate, durationMin: plannedSessions.durationMin, status: plannedSessions.status, completedRef: plannedSessions.completedRef })
      .from(plannedSessions)
      .where(and(eq(plannedSessions.kind, kind), lt(plannedSessions.localDate, before)))
      .orderBy(asc(plannedSessions.localDate), asc(plannedSessions.slot));
    cardioMin[kind] = fitnessCardioMin(
      kind,
      past.map((p) => ({ localDate: p.localDate, durationMin: p.durationMin, done: p.status === "done" || p.completedRef !== null })),
      ws,
    );
  }
  const drafts = buildFitnessWeek({ weekStart: ws, settings, cardioMin });
  const allItems = drafts.flatMap((d) => itemsFor(d) ?? []);
  const hist = allItems.length ? await strengthHistory(db, allItems) : new Map<string, History>();
  const increments = allItems.length ? await exerciseIncrements(db) : new Map<string, number>();
  const index = Math.round((Date.parse(`${ws}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / (DAYS_PER_WEEK * MS_PER_DAY));
  const meta: WeekMeta = { index, phase: "fitness", recovery: false, gainPhase: false };
  return drafts.map((d) => {
    const items = itemsFor(d);
    const details: Record<string, unknown> = { ...d.details, week: meta };
    if (items) {
      details.prescription = prescribe(items, hist, { recoveryWeek: false, taper: false, jointStatus: settings.jointStatus }, increments);
    }
    return { ...d, details, weekStart: ws, generatedAt: now };
  });
}

/**
 * Refills a fitness week's days ≥ from (≤ until) that have no rows left, after replaceFrom deleted
 * them. Plans only what the week is still missing (lift templates not kept, then a Stairmaster and a
 * Pilates if none is kept), placed on the free training days left (not rest days): lifts first,
 * spread out from the lifts already kept, then the Stairmaster off the day after a Lower, then
 * Pilates. Each item keeps its fresh draft (prescription, minutes); an upper lift keeps its walk.
 * What does not fit is dropped, lifts last. Every other refilled day gets a rest row.
 */
async function refillFitnessWeek(
  db: Db,
  ws: string,
  from: string,
  until: string | null,
  settings: PlanSettings,
  today: string,
  now: Date,
): Promise<number> {
  const drafts = await generateFitnessWeek(db, ws, settings, today, now);
  if (!drafts.length) return 0;
  const kept = await rowsOfWeek(db, ws);
  const templateOf = (r: { kind: string; details: unknown }) =>
    r.kind === "strength"
      ? (r.details as { template?: StrengthTemplate }).template
      : undefined;
  const dayIdx = (d: string) =>
    Math.round(
      (Date.parse(`${d}T00:00:00Z`) - Date.parse(`${ws}T00:00:00Z`)) /
        MS_PER_DAY,
    );
  const keptDates = new Set(kept.map((r) => r.localDate));
  const fill = Array.from({ length: DAYS_PER_WEEK }, (_, i) =>
    addDays(ws, i),
  ).filter(
    (d) => d >= from && (until === null || d <= until) && !keptDates.has(d),
  );
  const rest = new Set(
    [settings.restDow, settings.secondRestDow].filter(
      (x): x is number => x !== null,
    ),
  );
  const free = fill.filter((d) => !rest.has(dayIdx(d)));

  const keptTemplates = new Set(kept.map(templateOf).filter(Boolean));
  const missingLifts = (
    ["upperA", "lower", "upperB"] as StrengthTemplate[]
  ).filter((t) => !keptTemplates.has(t));
  const keptLiftIdx = kept
    .filter((r) => r.kind === "strength")
    .map((r) => dayIdx(r.localDate));
  // Lift days: the free days whose minimum gap to each other and to kept lifts (wrapping the week) is largest.
  const minGap = (days: number[]) => {
    const all = [...new Set([...days, ...keptLiftIdx])].sort((a, b) => a - b);
    if (all.length < 2) return DAYS_PER_WEEK;
    return Math.min(
      ...all.map((d, k) =>
        k + 1 < all.length ? all[k + 1] - d : DAYS_PER_WEEK - d + all[0],
      ),
    );
  };
  const n = Math.min(missingLifts.length, free.length);
  let best: string[] = [];
  let bestGap = -1;
  const pick = (start: number, chosen: string[]) => {
    if (chosen.length === n) {
      const g = minGap(chosen.map(dayIdx));
      if (g > bestGap) [best, bestGap] = [chosen, g];
      return;
    }
    for (let k = start; k < free.length; k++) pick(k + 1, [...chosen, free[k]]);
  };
  pick(0, []);
  const place = new Map<string, Insert[]>();
  const draftFor = (pred: (r: Insert) => boolean) => drafts.find(pred);
  best.forEach((date, k) => {
    const t = missingLifts[k];
    const lift = draftFor((r) => templateOf(r) === t)!;
    const walk =
      t === "lower"
        ? undefined
        : draftFor(
            (r) => r.kind === "incline_walk" && r.localDate === lift.localDate,
          );
    place.set(
      date,
      [lift, ...(walk ? [walk] : [])].map((r) => ({ ...r, localDate: date })),
    );
  });
  const lowerIdx = [...kept, ...[...place.values()].flat()]
    .filter((r) => templateOf(r) === "lower")
    .map((r) => dayIdx(r.localDate));
  const open = () => free.filter((d) => !place.has(d));
  const keptKinds = new Set(kept.map((r) => r.kind));
  for (const kind of ["stairmaster", "pilates"] as const) {
    if (keptKinds.has(kind)) continue;
    const draft = draftFor((r) => r.kind === kind);
    const days = open();
    const date =
      (kind === "stairmaster"
        ? days.find((d) => !lowerIdx.some((l) => Math.abs(dayIdx(d) - l) === 1))
        : undefined) ?? days[0];
    if (draft && date) place.set(date, [{ ...draft, localDate: date }]);
  }
  const week = (drafts[0].details as { week: WeekMeta }).week;
  const rows: Insert[] = fill.flatMap((date) =>
    (
      place.get(date) ?? [
        {
          localDate: date,
          slot: 0,
          kind: "rest",
          title: "Rest",
          durationMin: 0,
          intensity: "easy",
          details: { week },
          ruleIds: ["fitness.week"],
          weekStart: ws,
          generatedAt: now,
        } as Insert,
      ]
    ).map((r, slot) => ({ ...r, slot })),
  );
  return insertRows(db, rows);
}

async function insertRows(db: Db, rows: Insert[]): Promise<number> {
  if (!rows.length) return 0;
  const inserted = await db
    .insert(plannedSessions)
    .values(rows)
    .onConflictDoNothing({ target: [plannedSessions.localDate, plannedSessions.slot] })
    .returning({ id: plannedSessions.id });
  return inserted.length;
}

/**
 * Deletes the replaceable planned rows from `from` (through `until`, when given) and regenerates
 * them under the current settings. Shared by regenerateFuture and the provisional-week rebuild.
 * - Deleted: local_date ≥ from, status 'planned', no completed_ref, only on days with no kept
 *   (done, skipped or completed) row, and only where `guard` holds. A partly done day stays as is.
 * - Regenerated: each week that lost rows, oldest first so each sees the one before it in its
 *   history; only days ≥ from (≤ until) that have no rows left are filled.
 * - Whole-week caps (final review A): the week's whole layout fills the days when its new rows
 *   plus the kept rows fit every target, so a mid-week rebuild with nothing changed keeps the
 *   week as it was. Otherwise the new layout is built from the week's targets less the
 *   minutes on the rows it keeps, so kept + new never exceeds the week's caps (when the kept rows
 *   alone exceed a target, nothing of that sport is added). The new layout still spans the whole
 *   week, and its sessions on days that are not being filled are dropped, which can only
 *   under-plan. A long session of a sport that the kept rows already hold is dropped too (one long
 *   session per sport per week), and in walk-run weeks a new run next to a kept run is dropped.
 * - recommendation_log rows pointing at the deleted sessions are deleted first: an ON DELETE SET
 *   NULL would collide on the (date, session, rule) unique key, which treats nulls as equal.
 */
async function replaceFrom(
  db: Db,
  from: string,
  until: string | null,
  guard: SQL | undefined,
  now: Date,
  tz: string,
): Promise<{ deleted: number; created: number }> {
  const today = localDate(now, tz);
  const deletable = and(
    gte(plannedSessions.localDate, from),
    until === null ? undefined : lte(plannedSessions.localDate, until),
    eq(plannedSessions.status, "planned"),
    isNull(plannedSessions.completedRef),
    sql`not exists (select 1 from ${plannedSessions} k where k.local_date = ${plannedSessions.localDate} and (k.status <> 'planned' or k.completed_ref is not null))`,
    guard,
  );
  await db
    .delete(recommendationLog)
    .where(inArray(recommendationLog.plannedSessionId, db.select({ id: plannedSessions.id }).from(plannedSessions).where(deletable)));
  const deleted = await db.delete(plannedSessions).where(deletable).returning({ weekStart: plannedSessions.weekStart });
  if (!deleted.length) return { deleted: 0, created: 0 };

  const settings = await getPlanSettings(db, now, tz);
  const weeks = [...new Set(deleted.map((d) => d.weekStart))].sort();
  if (settings.planKind === "fitness") {
    let made = 0;
    for (const ws of weeks) made += await refillFitnessWeek(db, ws, from, until, settings, today, now);
    return { deleted: deleted.length, created: made };
  }
  const cal = seasonCalendar(settings);
  let created = 0;
  const { walkRunWeeks } = RULES["volume.run"].params;
  for (const ws of weeks) {
    const keptRows = await rowsOfWeek(db, ws);
    const keptDates = new Set(keptRows.map((r) => r.localDate));
    const keptLong = new Set(keptRows.filter((r) => isEndurance(r.kind) && isLong(r)).map((r) => r.kind));
    const keptRunDates = keptRows.filter((r) => r.kind === "run").map((r) => r.localDate);
    const index = cal.weeks.find((w) => w.weekStart === ws)?.index;
    const walkRun = (index ?? walkRunWeeks) < walkRunWeeks;
    const fill = (drafts: Insert[]) =>
      drafts.filter(
        (r) =>
          r.localDate >= from &&
          (until === null || r.localDate <= until) &&
          !keptDates.has(r.localDate) &&
          // One long session per sport per week: a long session already kept is not repeated.
          !(isLong(r) && keptLong.has(r.kind)) &&
          // Walk-run weeks never run on consecutive days, kept runs included.
          !(walkRun && r.kind === "run" && keptRunDates.some((d) => d === addDays(r.localDate, -1) || d === addDays(r.localDate, 1))),
      );
    // The week's whole layout first: when its filled days plus the kept rows fit the targets (the
    // usual case when the kept days followed the same layout), the rest of the week stays as the
    // engine lays it out. Otherwise the layout from the targets left after the kept rows.
    let rows = keptRows.length ? fill(await generateWeek(db, ws, settings, cal, today, tz, now)) : [];
    const fits = index !== undefined && rows.length > 0 && withinTargets(await fullTargets(db, cal, index, settings, today, tz), [...keptRows, ...rows]);
    if (!fits) rows = fill(await generateWeek(db, ws, settings, cal, today, tz, now, keptRows));
    created += await insertRows(db, rows);
  }
  return { deleted: deleted.length, created };
}

/**
 * Generates and stores the week starting `weekStart` if it has no rows yet. A week whose last
 * day is before today is never generated; the current week is generated whole (past days too)
 * only when none of it exists. Idempotent via `on conflict (local_date, slot) do nothing`. Returns
 * whether any rows were written or replaced.
 *
 * Rulings 15a and 16a: a week generated before its own Monday (a preview) is PROVISIONAL,
 * because its history used planned minutes for the unfinished week before it. Once today ≥
 * weekStart, a provisional week is rebuilt from true actuals, but only its days ≥ today, and only
 * while every row in the week was generated before local midnight of weekStart, is still
 * 'planned' and has no completed_ref. Past days are never rewritten. The rebuilt rows carry a
 * newer generated_at, so the week is rebuilt at most once.
 */
export async function ensureWeek(db: Db, weekStart: string, now: Date, tz: string): Promise<boolean> {
  const today = localDate(now, tz);
  if (weekEnd(weekStart) < today) return false;
  const inWeek = and(gte(plannedSessions.localDate, weekStart), lte(plannedSessions.localDate, weekEnd(weekStart)));
  const [existing] = await db.select({ id: plannedSessions.id }).from(plannedSessions).where(inWeek).limit(1);
  if (existing) {
    if (today < weekStart) return false;
    const monday = new Date(zonedLocalToUtc(`${weekStart}T00:00`, tz));
    const provisional = sql`not exists (select 1 from ${plannedSessions} k where k.local_date between ${weekStart} and ${weekEnd(weekStart)} and (k.status <> 'planned' or k.completed_ref is not null or k.generated_at >= ${monday.toISOString()}::timestamptz))`;
    const { deleted, created } = await replaceFrom(db, today, weekEnd(weekStart), provisional, now, tz);
    return deleted + created > 0;
  }
  const settings = await getPlanSettings(db, now, tz);
  const rows =
    settings.planKind === "fitness"
      ? await generateFitnessWeek(db, weekStart, settings, today, now)
      : await generateWeek(db, weekStart, settings, seasonCalendar(settings), today, tz, now);
  return (await insertRows(db, rows)) > 0;
}

/**
 * After a settings change (call it after updatePlanSettings): deletes future planned rows and
 * regenerates them under the new settings (see replaceFrom). fromDate is clamped to today, so
 * past rows are never touched, and today's completions are marked first so a session already
 * done today is kept.
 */
export async function regenerateFuture(
  db: Db,
  fromDate: string,
  now: Date,
  tz: string,
): Promise<{ deleted: number; created: number }> {
  const today = localDate(now, tz);
  await markCompletion(db, today, tz);
  return replaceFrom(db, fromDate < today ? today : fromDate, null, undefined, now, tz);
}

/** Planned sessions for one day, in slot order. */
async function rowsOfDay(db: Db, date: string): Promise<Row[]> {
  return db.select().from(plannedSessions).where(eq(plannedSessions.localDate, date)).orderBy(asc(plannedSessions.slot));
}

type DayActivities = {
  cardio: { id: string; kind: string; startedAt: Date; durationS: number }[];
  lifts: { id: string; startedAt: Date; endedAt: Date | null; planRef: string | null }[];
  whoopFree: { id: string; sport: string | null }[];
};

/**
 * What was done on `date`: its cardio entries, finished strength sessions, and the WHOOP workouts
 * that started that local day (by their own offset, else `tz`), are linked to no log, aren't
 * dismissed, and don't overlap a logged entry of their own kind.
 */
async function dayActivities(db: Db, date: string, tz: string): Promise<DayActivities> {
  const dayMs = Date.parse(`${date}T00:00:00Z`);
  // The three reads are independent: they load together.
  const [cardio, lifts, whoopRows] = await Promise.all([
    db
      .select({ id: cardioEntries.id, kind: cardioEntries.kind, startedAt: cardioEntries.startedAt, durationS: cardioEntries.durationS })
      .from(cardioEntries)
      .where(eq(cardioEntries.localDate, date))
      .orderBy(asc(cardioEntries.startedAt)),
    db
      .select({ id: strengthSessions.id, startedAt: strengthSessions.startedAt, endedAt: strengthSessions.endedAt, planRef: strengthSessions.planRef })
      .from(strengthSessions)
      .where(and(eq(strengthSessions.localDate, date), sql`${strengthSessions.endedAt} is not null`))
      .orderBy(asc(strengthSessions.startedAt)),
    db
      .select({ id: workouts.id, start: workouts.start, end: workouts.end, offset: workouts.timezoneOffset, sport: workouts.sportName })
      .from(workouts)
      .where(
        and(
          gte(workouts.start, new Date(dayMs - MS_PER_DAY)),
          lt(workouts.start, new Date(dayMs + 2 * MS_PER_DAY)),
          sql`not exists (select 1 from ${cardioEntries} where ${cardioEntries.whoopWorkoutId} = ${workouts.id})`,
          sql`not exists (select 1 from ${strengthSessions} where ${strengthSessions.whoopWorkoutId} = ${workouts.id})`,
          notDismissed,
        ),
      )
      .orderBy(asc(workouts.start)),
  ]);
  const whoop = whoopRows.filter((w) => localDateAtOffset(w.start, w.offset, tz) === date);
  const logged: Span[] = [
    ...cardio.map((c) => ({ kind: c.kind, start: c.startedAt, end: new Date(c.startedAt.getTime() + c.durationS * 1000) })),
    ...lifts.map((l) => ({ kind: "strength" as const, start: l.startedAt, end: l.endedAt ?? l.startedAt })),
  ];
  return { cardio, lifts, whoopFree: whoop.filter((w) => !overlapsLogged(w, logged)) };
}

const forPlan = (l: { planRef: string | null }) => l.planRef !== null && l.planRef !== NO_PLAN;

/** The refs of `a` that can complete a session of `kind`: logs of that kind first, then WHOOP. */
function activityRefs(a: DayActivities, kind: CompleteKind): string[] {
  const sports = isPlanKind(kind) ? PLAN_SPORTS[kind] : whoopSports(kind);
  return [
    ...(kind === "strength"
      ? a.lifts.filter((l) => !forPlan(l)).map((l) => `strength:${l.id}`)
      : kind === "pilates"
        ? []
        : a.cardio.filter((c) => c.kind === kind).map((c) => `cardio:${c.id}`)),
    ...a.whoopFree.filter((w) => w.sport !== null && sports.includes(w.sport)).map((w) => `whoop:${w.id}`),
  ];
}

async function usedRefs(db: Db, refs: string[]): Promise<Set<string | null>> {
  if (!refs.length) return new Set();
  const rows = await db.select({ ref: plannedSessions.completedRef }).from(plannedSessions).where(inArray(plannedSessions.completedRef, refs));
  return new Set(rows.map((r) => r.ref));
}

/**
 * Marks planned swim/bike/run/strength sessions on `date` done when a matching activity exists:
 * a cardio_entries row of the same kind ("cardio:<id>"), a finished strength_session
 * ("strength:<id>"), or else an unlinked WHOOP workout that started that local day (by its own
 * offset, else `tz`) with a sport from link-whoop's SPORTS list ("whoop:<id>"). Generic WHOOP
 * "activity" never completes a session, and a WHOOP workout overlapping a logged entry of its own
 * kind is skipped (it is that entry, recorded twice). Each activity completes at most one
 * session. A finished workout started for a planned lift (its plan_ref) completes that lift
 * first, whatever its kind, and never any other, taking over a WHOOP check on that lift.
 *
 * A swapped day: a swim, ride or run with nothing done that day takes an unused activity of its
 * sport from the day after, else the day before, when that day is in the same week and has no
 * session of that sport planned (a long ride moved onto the rest day next to it). Returns how many
 * sessions were newly marked.
 */
export async function markCompletion(db: Db, date: string, tz: string): Promise<number> {
  // A manual check is open too: a matching activity upgrades it to a real ref.
  const day = await rowsOfDay(db, date);
  const rows = day.filter((r) => (r.status === "planned" || r.completedManual) && r.completedRef === null);
  const open = rows.filter((r) => (LINK_KINDS as string[]).includes(r.kind) || isPlanKind(r.kind));
  // A lift WHOOP checked off stays open to the workout logged for it.
  const openLifts = [...rows, ...day.filter(whoopChecked)].filter((r) => LIFT_KINDS.has(r.kind));
  if (!open.length && !openLifts.length) return 0;

  const acts = await dayActivities(db, date, tz);
  const candidates = (kind: CompleteKind) => activityRefs(acts, kind);
  const targeted = acts.lifts.filter(forPlan).map((l) => ({ ref: `strength:${l.id}`, sessionId: l.planRef as string }));
  const openPlanKinds = PLAN_KINDS.filter((k) => open.some((r) => r.kind === k));
  const all = [...new Set([...LINK_KINDS.flatMap(candidates), ...openPlanKinds.flatMap(candidates), ...targeted.map((t) => t.ref)])];
  const used = await usedRefs(db, all);

  const pairs: { id: string; ref: string }[] = [];
  for (const t of targeted) {
    if (used.has(t.ref) || !openLifts.some((r) => r.id === t.sessionId)) continue;
    pairs.push({ id: t.sessionId, ref: t.ref });
    used.add(t.ref);
  }
  for (const s of open) {
    if (pairs.some((p) => p.id === s.id)) continue;
    const ref = candidates(s.kind as CompleteKind).find((c) => !used.has(c));
    if (!ref) continue;
    pairs.push({ id: s.id, ref });
    used.add(ref);
  }

  for (const s of open) {
    if (!isEndurance(s.kind) || s.completedManual || pairs.some((p) => p.id === s.id)) continue;
    for (const n of [addDays(date, 1), addDays(date, -1)]) {
      if (weekStartOf(n) !== weekStartOf(date)) continue;
      if ((await rowsOfDay(db, n)).some((r) => r.kind === s.kind)) continue;
      const refs = activityRefs(await dayActivities(db, n, tz), s.kind);
      const taken = await usedRefs(db, refs);
      const ref = refs.find((c) => !used.has(c) && !taken.has(c));
      if (!ref) continue;
      pairs.push({ id: s.id, ref });
      used.add(ref);
      break;
    }
  }

  let marked = 0;
  for (const { id, ref } of pairs) {
    const done = await db
      .update(plannedSessions)
      .set({ status: "done", completedRef: ref, completedManual: false })
      .where(
        and(
          eq(plannedSessions.id, id),
          or(
            and(or(eq(plannedSessions.status, "planned"), eq(plannedSessions.completedManual, true)), isNull(plannedSessions.completedRef)),
            like(plannedSessions.completedRef, `${WHOOP_REF}%`),
          ),
        ),
      )
      .returning({ id: plannedSessions.id });
    if (done.length) marked++;
    // The logged workout replaces the WHOOP check, so that WHOOP activity is this workout, not a second one.
    const whoopRef = day.find((r) => r.id === id && whoopChecked(r))?.completedRef;
    if (done.length && whoopRef) {
      await db
        .update(strengthSessions)
        .set({ whoopWorkoutId: whoopRef.slice(WHOOP_REF.length) })
        .where(and(eq(strengthSessions.id, ref.slice(STRENGTH_REF.length)), isNull(strengthSessions.whoopWorkoutId)));
    }
  }
  return marked;
}

/**
 * Checks a session off by hand, or undoes a hand check. Checking needs a planned session on or
 * before `today`; unchecking only clears a manual check (a logged or WHOOP completion stays).
 * Each is one guarded update, so a refused call changes nothing.
 */
export async function setManualDone(db: Db, sessionId: string, done: boolean, today: string): Promise<"done" | "undone" | "refused"> {
  const changed = done
    ? await db
        .update(plannedSessions)
        .set({ status: "done", completedManual: true })
        .where(and(eq(plannedSessions.id, sessionId), eq(plannedSessions.status, "planned"), lte(plannedSessions.localDate, today)))
        .returning({ id: plannedSessions.id })
    : await db
        .update(plannedSessions)
        .set({ status: "planned", completedManual: false })
        .where(and(eq(plannedSessions.id, sessionId), eq(plannedSessions.completedManual, true), isNull(plannedSessions.completedRef)))
        .returning({ id: plannedSessions.id });
  if (!changed.length) return "refused";
  return done ? "done" : "undone";
}

/**
 * markCompletion for every day of the week starting `weekStart`, from its Monday through
 * `today` (clamped to the week's Sunday); a week that starts after today marks nothing. Returns
 * how many sessions were newly marked.
 */
export async function markCompletionThrough(db: Db, weekStart: string, today: string, tz: string): Promise<number> {
  let marked = 0;
  for (let d = weekStart; d <= today && d <= weekEnd(weekStart); d = addDays(d, 1)) marked += await markCompletion(db, d, tz);
  return marked;
}

/**
 * Ruling 14b: plyometric lines are served only while the adapted session still has
 * details.plyo === true. A session swapped to another kind (a lift, lower-leg block or core
 * turned into mobility or rest) serves no prescription.
 */
function servePrescription(stored: Row, s: AdaptedSession): AdaptedSession {
  const rx = s.details.prescription as { exercise: string }[] | undefined;
  if (!rx) return s;
  const details = { ...s.details };
  if (s.kind !== stored.kind) delete details.prescription;
  else if (s.kind === "strength" && details.plyo !== true) details.prescription = rx.filter((p) => !PLYO_NAMES.has(p.exercise));
  else return s;
  return { ...s, details };
}

/**
 * Read only: a past day's sessions exactly as stored, with no adaptation, completion marking,
 * week generation or rule logging. An empty list means nothing was planned that day.
 */
export async function storedDaySessions(db: Db, date: string): Promise<DaySession[]> {
  return (await rowsOfDay(db, date)).map((row) => ({
    ...toDraft(row),
    adjusted: false,
    reasons: [],
    id: row.id,
    status: row.status,
    completedRef: row.completedRef,
    completedManual: row.completedManual,
  }));
}

const NO_SESSION_CHANGED = "No session changed";
/** recommendation_log.adapted on a session row whose session was not changed. */
const UNCHANGED = { unchanged: true } as const;

/**
 * Read only: the sessions a day's logged rules changed, keyed by planned session id, with what
 * each became (null on rows logged before snapshots were kept) and the reasons. "Not enough data"
 * and session-less rows are not changes.
 */
export async function loggedChanges(
  db: Db,
  date: string,
): Promise<Map<string, { now: AdaptedSnapshot | null; reasons: { ruleId: string; text: string }[] }>> {
  const rows = await db
    .select()
    .from(recommendationLog)
    .where(eq(recommendationLog.localDate, date))
    .orderBy(asc(recommendationLog.createdAt), asc(recommendationLog.ruleId));
  const out = new Map<string, { now: AdaptedSnapshot | null; reasons: { ruleId: string; text: string }[] }>();
  for (const r of rows) {
    if (!r.plannedSessionId || r.effect === NOT_ENOUGH_DATA || r.effect === NO_SESSION_CHANGED) continue;
    if ((r.adapted as { unchanged?: boolean } | null)?.unchanged === true) continue;
    const entry = out.get(r.plannedSessionId) ?? { now: null, reasons: [] };
    entry.now ??= (r.adapted as AdaptedSnapshot | null) ?? null;
    entry.reasons.push({ ruleId: r.ruleId, text: r.effect });
    out.set(r.plannedSessionId, entry);
  }
  return out;
}

/**
 * Display only (nothing is written): a later day of the current week under today's pain hold or
 * restricted joint status. Runs show as easy rides and plyometrics are removed (adapt step 1
 * only, via applyPainHold), with the plyometric lines stripped from the prescription as on
 * today. Rows that are no longer 'planned' are shown as stored.
 */
export function holdDayView(stored: Row[], r: Pick<Readiness, "painHold" | "jointRestricted">): DaySession[] {
  const adapted = applyPainHold(stored.map(toDraft), r).sessions;
  return stored.map((row, i) => {
    const base = { id: row.id, status: row.status, completedRef: row.completedRef, completedManual: row.completedManual };
    if (row.status !== "planned") return { ...toDraft(row), adjusted: false, reasons: [], ...base };
    const s = servePrescription(row, adapted[i]);
    return { ...s, ...base, ...(s.adjusted ? { before: snapshotOf(toDraft(row)) } : {}) };
  });
}

/**
 * The day's sessions after daily adaptation, plus readiness. Marks this week's completions
 * through today, makes sure the week exists, adapts at read time (nothing is written back to
 * planned_sessions) and, for today only, logs each rule that fired: one row per (session,
 * rule) from the sessions' reasons, and a session-less row for a fired rule no session cites.
 * Rows are upserted on the unique key (effect and inputs refreshed), so re-reading adds no
 * duplicates; "not enough data" rows for the day are removed once readiness is known.
 */
export function getDayPlan(db: Db, date: string, now: Date, tz: string): Promise<DayPlan> {
  // One page often asks twice (the training and fuel cards); within a server render the plan is
  // built, marked and logged once. Outside a render, React's cache doesn't memoize.
  const plans = dayPlansThisRequest();
  const key = `${date}|${localDate(now, tz)}|${tz}`;
  let plan = plans.get(key);
  if (!plan) {
    plan = buildDayPlan(db, date, now, tz);
    plans.set(key, plan);
  }
  return plan;
}

type DayPlan = { sessions: DaySession[]; readiness: Readiness };
const dayPlansThisRequest = cache((): Map<string, Promise<DayPlan>> => new Map());

async function buildDayPlan(db: Db, date: string, now: Date, tz: string): Promise<DayPlan> {
  const today = localDate(now, tz);
  const thisWeek = weekStartOf(today);
  // Completions first, so a session done earlier this week blocks a provisional rebuild; then
  // again, so a session generated just now can be matched (Ruling 16a). On a Monday, yesterday
  // closes last week and is marked too.
  await markCompletionThrough(db, thisWeek, today, tz);
  if (addDays(today, -1) < thisWeek) await markCompletion(db, addDays(today, -1), tz);
  // The second pass only matters when ensureWeek just wrote rows.
  if (await ensureWeek(db, weekStartOf(date), now, tz)) await markCompletionThrough(db, thisWeek, today, tz);

  const [stored, settings] = await Promise.all([rowsOfDay(db, date), getPlanSettings(db, now, tz)]);
  const r = readiness(await loadDayInputs(db, date, tz, settings));
  const adapted = adapt(stored.map(toDraft), r, getWearable().recoveryLabel).sessions;
  // A session already done (or skipped) keeps today's cuts, so it shows what was asked for, but is
  // never swapped to another sport: a finished run stays a run.
  const sessions: DaySession[] = adapted.map((a, i) => {
    const swapped = stored[i].status !== "planned" && a.kind !== stored[i].kind;
    const s = swapped ? { ...toDraft(stored[i]), adjusted: false, reasons: [] } : a;
    return {
      ...servePrescription(stored[i], s),
      id: stored[i].id,
      status: stored[i].status,
      completedRef: stored[i].completedRef,
      completedManual: stored[i].completedManual,
      ...(s.adjusted ? { before: snapshotOf(toDraft(stored[i])) } : {}),
    };
  });

  if (date === today) {
    const inputsOf = (ruleId: string) => {
      const f = r.fired.filter((x) => x.ruleId === ruleId).map((x) => x.inputs);
      return f.length === 1 ? f[0] : f.length ? { entries: f } : {};
    };
    const logs: (typeof recommendationLog.$inferInsert)[] = [];
    const cited = new Set<string>();
    for (const s of sessions) {
      const byRule = new Map<string, string[]>();
      for (const x of s.reasons) byRule.set(x.ruleId, [...(byRule.get(x.ruleId) ?? []), x.text]);
      // What the session became, kept so a past day can still show its before/now view. A note
      // that changed nothing says so, so it is never mistaken for a row logged before snapshots.
      const adapted: AdaptedSnapshot | typeof UNCHANGED = s.adjusted ? snapshotOf(s) : UNCHANGED;
      for (const [ruleId, texts] of byRule) {
        cited.add(ruleId);
        logs.push({ localDate: date, plannedSessionId: s.id, ruleId, inputs: inputsOf(ruleId), effect: texts.join(" · "), adapted });
      }
    }
    for (const ruleId of new Set(r.fired.map((f) => f.ruleId))) {
      if (!cited.has(ruleId)) {
        logs.push({ localDate: date, plannedSessionId: null, ruleId, inputs: inputsOf(ruleId), effect: NO_SESSION_CHANGED });
      }
    }
    // A rule that no longer applies today (say pain monitoring was turned off) leaves no row
    // behind, so the day's before/now view shows only what really applied.
    const keep = new Set(logs.map((l) => `${l.plannedSessionId ?? ""}|${l.ruleId}`));
    const stale = (
      await db
        .select({ id: recommendationLog.id, sessionId: recommendationLog.plannedSessionId, ruleId: recommendationLog.ruleId, effect: recommendationLog.effect })
        .from(recommendationLog)
        .where(eq(recommendationLog.localDate, date))
    ).filter((x) => x.effect !== NOT_ENOUGH_DATA && !keep.has(`${x.sessionId ?? ""}|${x.ruleId}`));
    if (stale.length) await db.delete(recommendationLog).where(inArray(recommendationLog.id, stale.map((x) => x.id)));
    // Ruling 15b: re-reading refreshes a row's effect and inputs (e.g. once recovery is scored).
    if (logs.length) {
      await db
        .insert(recommendationLog)
        .values(logs)
        .onConflictDoUpdate({
          target: [recommendationLog.localDate, recommendationLog.plannedSessionId, recommendationLog.ruleId],
          set: { effect: sql`excluded.effect`, inputs: sql`excluded.inputs`, adapted: sql`excluded.adapted` },
        });
    }
    // A "not enough data" row no longer applies once readiness is known; a scored day cites
    // other rules for that session, so the upsert alone would leave the stale row behind.
    if (r.color !== "unknown") {
      await db
        .delete(recommendationLog)
        .where(and(eq(recommendationLog.localDate, date), eq(recommendationLog.effect, NOT_ENOUGH_DATA)));
    }
  }
  return { sessions, readiness: r };
}

/**
 * The 7 days of the week starting `weekStart`, each with its stored sessions and status. Marks
 * the week's completions through today first, unless `prepared` says getDayPlan already did that
 * for this week (it marks the current week and makes sure it exists).
 */
export async function getWeekPlan(
  db: Db,
  weekStart: string,
  now: Date,
  tz: string,
  { prepared = false }: { prepared?: boolean } = {},
): Promise<{ date: string; sessions: Row[] }[]> {
  if (!prepared) {
    // Completions before ensureWeek, so a session done this week blocks a provisional rebuild.
    await markCompletionThrough(db, weekStart, localDate(now, tz), tz);
    await ensureWeek(db, weekStart, now, tz);
  }
  const rows = await rowsOfWeek(db, weekStart);
  return Array.from({ length: DAYS_PER_WEEK }, (_, i) => {
    const date = addDays(weekStart, i);
    return { date, sessions: rows.filter((r) => r.localDate === date) };
  });
}

const SCORED = "SCORED";

/**
 * Read only: today's strain target band (rule strain.dailyTarget) for `sessions`, learned from
 * the last lookbackDays of stored plans. A past day counts when every planned workout was done
 * (by a log, WHOOP or a check; a missed or skipped one would make it look like a lighter day of
 * that type) and it has a scored WHOOP cycle; its strain is the cycle running at local noon (the cycle
 * that began with the night before).
 */
export async function getStrainTarget(
  db: Db,
  date: string,
  sessions: readonly { kind: string; intensity: string; durationMin: number; details: Record<string, unknown> }[],
  tz: string,
): Promise<StrainTarget> {
  const { lookbackDays } = RULES["strain.dailyTarget"].params;
  const from = addDays(date, -lookbackDays);
  const to = addDays(date, -1);
  const rows = await db
    .select()
    .from(plannedSessions)
    .where(and(gte(plannedSessions.localDate, from), lte(plannedSessions.localDate, to)));
  const cycleRows = await db
    .select({ start: cycles.start, scoreState: cycles.scoreState, strain: cycles.strain })
    .from(cycles)
    .where(and(gte(cycles.start, new Date(noonOf(addDays(from, -1), tz))), lte(cycles.start, noonOf(to, tz))))
    .orderBy(asc(cycles.start));

  const byDay = new Map<string, Row[]>();
  for (const r of rows) byDay.set(r.localDate, [...(byDay.get(r.localDate) ?? []), r]);
  const history: { type: DayType; strain: number }[] = [];
  for (const [day, dayRows] of byDay) {
    if (dayRows.some((r) => r.kind !== "rest" && r.status !== "done" && r.completedRef === null)) continue;
    const noon = noonOf(day, tz).getTime();
    const cycle = cycleRows.filter((c) => c.start.getTime() <= noon).at(-1);
    if (!cycle || cycle.scoreState !== SCORED || cycle.strain === null) continue;
    history.push({ type: dayType(dayRows.map((r) => ({ ...r, details: r.details as Record<string, unknown> }))), strain: cycle.strain });
  }
  return strainTarget(dayType(sessions), history);
}

/** Today's lifting sessions with no logged workout yet, in slot order: what a workout can be started as. `checked` means WHOOP already checked it off. */
export async function todayLifts(db: Db, now: Date, tz: string): Promise<{ id: string; kind: string; title: string; checked: boolean }[]> {
  try {
    const { sessions } = await getDayPlan(db, localDate(now, tz), now, tz);
    return sessions
      .filter((s) => LIFT_KINDS.has(s.kind) && !s.completedRef?.startsWith(STRENGTH_REF))
      .map((s) => ({ id: s.id, kind: s.kind, title: s.title, checked: whoopChecked(s) }));
  } catch (err) {
    console.error("todayLifts failed:", err);
    return [];
  }
}

/** Yesterday's lifts WHOOP checked off with no workout logged: still loggable until the day after. */
export async function yesterdayLifts(db: Db, now: Date, tz: string): Promise<{ id: string; title: string; date: string }[]> {
  try {
    const date = addDays(localDate(now, tz), -1);
    await markCompletion(db, date, tz);
    return (await rowsOfDay(db, date))
      .filter((r) => LIFT_KINDS.has(r.kind) && whoopChecked(r))
      .map((r) => ({ id: r.id, title: r.title, date }));
  } catch (err) {
    console.error("yesterdayLifts failed:", err);
    return [];
  }
}

/**
 * Starts (or resumes) the workout for a lift from yesterday, dated and timed by the WHOOP activity
 * that checked it off and linked to it. Null when `plannedId` is not such a lift.
 */
export async function startYesterdayLift(db: Db, plannedId: string, now: Date, tz: string): Promise<{ id: string } | null> {
  const date = addDays(localDate(now, tz), -1);
  const [row] = await db.select().from(plannedSessions).where(eq(plannedSessions.id, plannedId));
  if (!row || row.localDate !== date || !whoopChecked(row)) return null;
  const whoopId = (row.completedRef as string).slice(WHOOP_REF.length);
  const [activity] = await db.select({ start: workouts.start }).from(workouts).where(eq(workouts.id, whoopId));
  if (!activity) return null;
  const session = await startOrResumeSession(db, activity.start, tz, plannedId);
  await db
    .update(strengthSessions)
    .set({ whoopWorkoutId: whoopId })
    .where(and(eq(strengthSessions.id, session.id), isNull(strengthSessions.whoopWorkoutId)));
  return session;
}

/**
 * Today's planned lifting, for a workout logged today: the prescription lines of today's adapted
 * strength, lower-leg and core sessions in slot order. `planRef` narrows it to the one session the
 * workout was started as (none for NO_PLAN); null, a workout from before that choice, gets them all. A session already completed by a log is
 * skipped; a hand or WHOOP check is not (logging it is how the check gets its details). A workout
 * started for one of yesterday's lifts gets that lift's stored lines. Any other day gets none: a
 * workout opened later is shown as logged, with no plan to fill in.
 *
 * The stored lines keep their sets and range, but the suggested weight is re-derived from each
 * lift's latest session before `currentSessionId` (a week's prescriptions are fixed when it is
 * built, and the two upper days share lifts). Never throws: logging must work without a plan.
 */
export async function todayPrescription(
  db: Db,
  sessionLocalDate: string,
  now: Date,
  tz: string,
  currentSessionId?: string,
  planRef: string | null = null,
): Promise<Prescription[]> {
  try {
    const today = localDate(now, tz);
    const late = planRef !== null && sessionLocalDate === addDays(today, -1);
    if ((sessionLocalDate !== today && !late) || planRef === NO_PLAN) return [];
    const sessions = late ? await storedDaySessions(db, sessionLocalDate) : (await getDayPlan(db, sessionLocalDate, now, tz)).sessions;
    const lines = sessions
      .filter((s) => LIFT_KINDS.has(s.kind) && !s.completedRef?.startsWith(STRENGTH_REF) && (planRef === null || s.id === planRef))
      .flatMap((s) => (s.details.prescription as Prescription[] | undefined) ?? []);
    const byName = await ensureExercisesByName(db, lines.map((p) => p.exercise));
    // History only: a plain lookup, so a rung the owner archived stays archived (ensure un-archives).
    const ladderNames = [...new Set(lines.flatMap((p) => (p.ladder ? CORE_LADDERS[p.ladder].map((r) => r.exercise) : [])))];
    const rungIds = new Map(
      ladderNames.length
        ? (await db.select({ id: exercises.id, name: exercises.name }).from(exercises).where(inArray(exercises.name, ladderNames))).map((r) => [r.name, r.id])
        : [],
    );
    const increments = await exerciseIncrements(db);
    const out: Prescription[] = [];
    for (const p of lines) {
      if (p.ladder) {
        // core.progression: a rung earned since the week was built shows up on the next core day.
        const history = new Map<string, History>();
        for (const r of CORE_LADDERS[p.ladder]) {
          const id = rungIds.get(r.exercise);
          history.set(r.exercise, id ? await lastTime(db, id, currentSessionId) : null);
        }
        const taper = p.ruleIds.includes("strength.taper");
        const recoveryWeek = !taper && p.ruleIds.includes("season.recoveryWeek");
        out.push(corePrescription(p.ladder, history, { taper, recoveryWeek, jointStatus: "unrestricted", sets: p.sets }));
        continue;
      }
      if (!p.ruleIds.includes("strength.progression")) {
        out.push(p);
        continue;
      }
      const history = await lastTime(db, byName.get(p.exercise)!.id, currentSessionId);
      const increment = increments.get(p.exercise) ?? RULES["strength.progression"].params.defaultIncrementLb;
      out.push({ ...p, ...suggestLoad(p.repRange, history, increment) });
    }
    return out;
  } catch (err) {
    console.error("todayPrescription failed:", err);
    return [];
  }
}
