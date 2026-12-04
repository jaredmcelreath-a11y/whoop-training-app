/**
 * Swim sets (week.swimSets): what to do inside a planned swim. A warm-up, an optional technique
 * drill (easy swims), a main set of down-and-backs with short rests that fills the session, and
 * a cool-down. Reps grow on a fixed schedule, or from the longest recent nonstop swim when that
 * asks for more; once one rep would fill the main set it becomes a nonstop swim, and a long swim
 * opens with a nonstop swim a little longer than the recent one. Pure: every threshold is a rule param.
 */
import { RULES } from "@/lib/engine/rules/catalog";

// Unit constants, not tunable thresholds.
const M_PER_YD = 0.9144;
const PER_100 = 100;
const S_PER_MIN = 60;
const PERCENT = 100;
/** A down-and-back is two pool lengths. */
const LENGTHS_PER_DOWN_BACK = 2;
/** Shown distances round to this many yards or meters. */
const ROUND_TO = 5;

export type SwimDrill = { name: string; cue: string; min: number };
export type SwimRep = { downBacks: number; distance: number; unit: "yd" | "m"; restSeconds: number; repMin: number };
export type SwimSets = {
  warmUpMin: number;
  drill: SwimDrill | null;
  rep: SwimRep;
  mainMin: number;
  /** The whole main set is one nonstop swim. */
  nonstop: boolean;
  /** A long swim's main set opens with one nonstop swim of this many minutes, then reps (null: reps only). */
  nonstopMin?: number | null;
  coolDownMin: number;
};

export type SwimSetsInput = {
  durationMin: number;
  long: boolean;
  /** Season week index (0 = first week). */
  weekIndex: number;
  recovery: boolean;
  /** Which drill in the rotation (wraps). */
  drillIndex: number;
  poolLengthM: number;
  poolUnit: "yd" | "m" | "ft";
  /** Pace used to tell when one rep would fill the main set, and to size reps from minutes. */
  secPer100Yd: number;
  /** Longest swim logged as nonstop in the last nonstopLookbackDays days, in minutes (null: none). */
  nonstopBaselineMin?: number | null;
};

/**
 * Lays the parts out in `durationMin`; the drill goes first when the main set has no room. A
 * nonstop swim (`nonstopMin`) that would fill the main set makes the whole main set nonstop.
 */
function layout(durationMin: number, drill: SwimDrill | null, rep: SwimRep, nonstopMin: number | null = null): SwimSets | null {
  const P = RULES["week.swimSets"].params;
  const open = durationMin - P.warmUpMin - P.coolDownMin;
  if (open < P.minMainSetMin) return null;
  const keep = drill && open - drill.min >= P.minMainSetMin ? drill : null;
  const mainMin = open - (keep?.min ?? 0);
  const nonstop = rep.repMin >= mainMin || (nonstopMin !== null && nonstopMin >= mainMin);
  return {
    warmUpMin: P.warmUpMin,
    drill: keep,
    rep,
    mainMin,
    nonstop,
    nonstopMin: nonstop ? null : nonstopMin,
    coolDownMin: P.coolDownMin,
  };
}

export function planSwimSets(input: SwimSetsInput): SwimSets | null {
  const P = RULES["week.swimSets"].params;
  // A recovery week holds the step of the week before it.
  const week = input.recovery ? Math.max(0, input.weekIndex - 1) : input.weekIndex;
  const step = Math.floor(week / P.everyWeeks);
  const scheduleYd = P.startRepYd * (1 + P.repGrowthPct / PERCENT) ** step;
  // A recent nonstop swim sizes the reps instead when it asks for more: each about
  // easyRepOfNonstop of it, at the owner's pace.
  const baseline = input.nonstopBaselineMin ?? null;
  const baselineYd = baseline === null ? 0 : ((baseline * P.easyRepOfNonstop * S_PER_MIN) / input.secPer100Yd) * PER_100;
  const repYd = Math.max(scheduleYd, baselineYd);
  const downBackM = input.poolLengthM * LENGTHS_PER_DOWN_BACK;
  // Rounded down, so a rep never asks for more than the target; small early steps hold.
  const downBacks = Math.max(1, Math.floor((repYd * M_PER_YD) / downBackM + 1e-9));
  const unit = input.poolUnit === "m" ? "m" : "yd";
  const repM = downBacks * downBackM;
  const distance = Math.round((unit === "m" ? repM : repM / M_PER_YD) / ROUND_TO) * ROUND_TO;
  const rep: SwimRep = {
    downBacks,
    distance,
    unit,
    restSeconds: Math.max(P.minRestSeconds, P.startRestSeconds - step * P.restStepSeconds),
    repMin: ((repM / M_PER_YD / PER_100) * input.secPer100Yd) / S_PER_MIN,
  };
  const d = P.drills[input.drillIndex % P.drills.length];
  const drill = input.long ? null : { name: d.name, cue: d.cue, min: P.drillMin };
  // The long swim opens its main set with a nonstop swim a little longer than the recent one.
  const nonstopMin = input.long && baseline !== null ? Math.floor(baseline * (1 + P.nonstopGrowthPct / PERCENT)) : null;
  return layout(input.durationMin, drill, rep, nonstopMin);
}

/** The same reps refit to a new (shorter) duration; null when no main set fits. */
export function fitSwimSets(sets: SwimSets, durationMin: number): SwimSets | null {
  return layout(durationMin, sets.drill, sets.rep, sets.nonstopMin ?? null);
}
