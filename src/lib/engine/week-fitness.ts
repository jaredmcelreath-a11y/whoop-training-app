/**
 * The fitness plan's week (plan_kind = 'fitness'): three lifts spaced around the rest days with
 * an incline walk after each upper lift, a Stairmaster session away from the Lower day, and
 * Pilates. Pure: dates and data are parameters, every number is a rule param.
 */
import { RULES } from "@/lib/engine/rules/catalog";
import { addDays } from "@/lib/log/dates";
import type { PlanSettings } from "@/lib/plan/settings";
import { assertMonday, plyoAllowedFor, type PlannedSessionDraft, type StrengthTemplate } from "./week";

export type FitnessCardioKind = "incline_walk" | "stairmaster";

export type BuildFitnessWeekInput = {
  /** Monday of the week (YYYY-MM-DD, owner-local). */
  weekStart: string;
  settings: Pick<PlanSettings, "restDow" | "secondRestDow" | "jointStatus">;
  /** This week's minutes for each cardio kind (fitness.cardio). */
  cardioMin: Record<FitnessCardioKind, number>;
};

const DAYS_PER_WEEK = 7;
const LIFT_ORDER: StrengthTemplate[] = ["upperA", "lower", "upperB"];
const LIFT_TITLE: Record<StrengthTemplate, string> = { upperA: "Upper A", lower: "Lower", upperB: "Upper B" };
const NAME: Record<FitnessCardioKind | "pilates", string> = {
  incline_walk: "Incline walk",
  stairmaster: "Stairmaster",
  pilates: "Pilates",
};

export function fitnessTitle(kind: FitnessCardioKind | "pilates", min: number): string {
  return `${NAME[kind]} ${min} min`;
}

/** All k-element subsets of `xs`, in lexicographic order. */
function subsets(xs: number[], k: number): number[][] {
  if (k === 0) return [[]];
  const out: number[][] = [];
  xs.forEach((x, i) => {
    for (const rest of subsets(xs.slice(i + 1), k - 1)) out.push([x, ...rest]);
  });
  return out;
}

/** Smallest gap between consecutive days, counting the wrap into next week. */
function minGap(days: number[]): number {
  if (days.length < 2) return DAYS_PER_WEEK;
  let gap = DAYS_PER_WEEK - days[days.length - 1] + days[0];
  for (let i = 1; i < days.length; i++) gap = Math.min(gap, days[i] - days[i - 1]);
  return gap;
}

/** The lift days: the most evenly spaced choice, earliest on a tie. */
function liftDays(training: number[], n: number): number[] {
  if (training.length <= n) return training;
  let best: number[] = [];
  let bestGap = -1;
  for (const s of subsets(training, n)) {
    const g = minGap(s);
    if (g > bestGap) {
      best = s;
      bestGap = g;
    }
  }
  return best;
}

export function buildFitnessWeek(input: BuildFitnessWeekInput): PlannedSessionDraft[] {
  const { weekStart, settings, cardioMin } = input;
  assertMonday(weekStart);
  const FW = RULES["fitness.week"].params;
  const strengthMin = RULES["week.template"].params.strengthMin;

  const rest = new Set([settings.restDow, settings.secondRestDow ?? settings.restDow]);
  const training = Array.from({ length: DAYS_PER_WEEK }, (_, d) => d).filter((d) => !rest.has(d));
  const lifts = liftDays(training, FW.liftsPerWeek);
  const templates = LIFT_ORDER.slice(0, lifts.length);
  // With fewer than three lift days, the templates still go in order; Lower sits in the middle
  // only when all three are placed.
  const liftOf = new Map(lifts.map((d, i) => [d, templates[i]]));
  const lowerDow = [...liftOf].find(([, t]) => t === "lower")?.[0] ?? null;

  const free = training.filter((d) => !liftOf.has(d));
  let stairDow: number | null = null;
  let pilatesDow: number | null = null;
  if (free.length >= 2) {
    const away = free.filter((d) => lowerDow === null || Math.abs(d - lowerDow) !== 1);
    stairDow = away[0] ?? free[0];
    pilatesDow = free.find((d) => d !== stairDow) ?? null;
  } else if (free.length === 1) {
    pilatesDow = free[0];
  }

  const plyo = plyoAllowedFor(settings.jointStatus);
  const out: PlannedSessionDraft[] = [];
  for (let dow = 0; dow < DAYS_PER_WEEK; dow++) {
    const localDate = addDays(weekStart, dow);
    const day: Omit<PlannedSessionDraft, "localDate" | "slot">[] = [];
    const template = liftOf.get(dow);
    if (template) {
      const details: Record<string, unknown> = { template, window: 0 };
      if (template === "lower" && plyo) details.plyo = true;
      day.push({
        kind: "strength",
        title: LIFT_TITLE[template],
        durationMin: strengthMin,
        intensity: "strength",
        details,
        ruleIds: ["strength.frequency", "fitness.week"],
      });
      if (template !== "lower") day.push(cardio("incline_walk", cardioMin.incline_walk));
    }
    if (dow === stairDow) day.push(cardio("stairmaster", cardioMin.stairmaster));
    if (dow === pilatesDow) {
      day.push({
        kind: "pilates",
        title: fitnessTitle("pilates", FW.pilatesMin),
        durationMin: FW.pilatesMin,
        intensity: "easy",
        details: { window: 0 },
        ruleIds: ["fitness.week"],
      });
    }
    if (!day.length) {
      day.push({ kind: "rest", title: "Rest", durationMin: 0, intensity: "easy", details: {}, ruleIds: ["fitness.week"] });
    }
    day.forEach((x, slot) => out.push({ localDate, slot, ...x }));
  }
  return out;
}

function cardio(kind: FitnessCardioKind, min: number): Omit<PlannedSessionDraft, "localDate" | "slot"> {
  return {
    kind,
    title: fitnessTitle(kind, min),
    durationMin: min,
    intensity: "z2",
    details: { window: 0 },
    ruleIds: ["fitness.cardio", "fitness.week"],
  };
}

/**
 * fitness.cardio: this week's minutes for `kind`. `past` is that kind's stored sessions dated
 * before both the week and today, oldest first. The minutes hold at the latest planned length
 * and step up only after they have held for everyWeeks weeks with at least minCompletion of the
 * sessions in that window done; never above maxMin.
 */
export function fitnessCardioMin(
  kind: FitnessCardioKind,
  past: readonly { localDate: string; durationMin: number; done: boolean }[],
  weekStart: string,
): number {
  const P = RULES["fitness.cardio"].params;
  const max = P.maxMin[kind];
  if (!past.length) return Math.min(P.startMin[kind], max);
  const base = Math.min(past[past.length - 1].durationMin, max);
  let i = past.length - 1;
  while (i > 0 && past[i - 1].durationMin === past[past.length - 1].durationMin) i--;
  const heldFrom = past[i].localDate;
  const windowFrom = addDays(weekStart, -DAYS_PER_WEEK * P.everyWeeks);
  if (heldFrom > windowFrom) return base;
  const window = past.filter((r) => r.localDate >= windowFrom);
  if (!window.length) return base;
  const done = window.filter((r) => r.done).length / window.length;
  return done >= P.minCompletion ? Math.min(base + P.stepMin, max) : base;
}
