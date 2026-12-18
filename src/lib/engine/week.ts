/**
 * Weekly session template: turns one week's phase and minute targets into concrete sessions
 * on specific days (swim, bike, run, strength, lower-leg blocks, core, rest), each tagged with
 * the rules that placed it. Pure: dates and data are parameters, every threshold is a rule param.
 */
import { RULES, type RuleId } from "@/lib/engine/rules/catalog";
import { focusRecoveryRunFactor, type Phase, type RunFocusWeek, type WeeklyTargets } from "@/lib/engine/season";
import { planSwimSets } from "@/lib/engine/swim-sets";
import { addDays } from "@/lib/log/dates";
import type { PlanSettings } from "@/lib/plan/settings";

// Mirrors the planned_sessions enums in src/db/schema.ts (the engine never imports @/db).
export type DraftKind =
  | "swim"
  | "bike"
  | "run"
  | "strength"
  | "lower_leg"
  | "core"
  | "mobility"
  | "rest"
  | "pilates"
  | "incline_walk"
  | "stairmaster";
export type DraftIntensity = "z1" | "z2" | "tempo" | "threshold" | "intervals" | "strength" | "easy";
export type StrengthTemplate = "upperA" | "lower" | "upperB";

export type PlannedSessionDraft = {
  localDate: string;
  slot: number;
  kind: DraftKind;
  title: string;
  durationMin: number;
  intensity: DraftIntensity;
  details: Record<string, unknown>;
  ruleIds: string[];
};

export type BuildWeekInput = {
  /** Monday of the week (YYYY-MM-DD, owner-local). */
  weekStart: string;
  /** Season week index (0 = first week); walk-run applies while < volume.run.walkRunWeeks. */
  weekIndex: number;
  phase: Phase;
  recovery: boolean;
  targets: WeeklyTargets;
  settings: PlanSettings;
  /** Longest single run in the last volume.run.longRunLookbackDays days; null = no extra cap. */
  longestRunMinLastLookback: number | null;
  /** Longest single swim in the last volume.swim.lookbackDays days (null = none); undefined skips the swim cap. */
  longestSwimMinLastLookback?: number | null;
  /** 0 in base, rising to 1 through build (see season.buildProgress); grows the long ride and run. */
  buildProgress?: number;
  /** Strength templates to place, in chronological order. Defaults to Upper A, Lower, Upper B. */
  strengthDays?: StrengthTemplate[];
  /** Longest swim logged as nonstop recently (week.swimSets), in minutes; null/undefined for none. */
  longestNonstopSwimMin?: number | null;
  /** season.runFocus: this week of a half-marathon block, or null/undefined outside one. */
  runFocus?: RunFocusWeek | null;
  /**
   * season.runFocus mile-based long run: the longest run of the last longRunLookbackDays days
   * through today, in miles (null = none), and how many weeks after the next upcoming long run this
   * week's falls (0 for the next one), so later weeks show the build as if each is done.
   */
  longestRunMiRecent?: number | null;
  longRunWeeksAhead?: number;
};

/**
 * season.runFocus: the long run's miles. One step past the longest recent run (rounded to a whole
 * mile) per week ahead, up to the peak; the last long run before race week may take the larger step.
 */
export function focusLongRunMi(longestMi: number, weeksAhead: number, weeksBefore: number): number {
  const RF = RULES["season.runFocus"].params;
  const prev = Math.round(longestMi) + RF.longRunStepMi * weeksAhead;
  const step = weeksBefore === 1 ? RF.longRunMaxStepMi : RF.longRunStepMi;
  return Math.min(RF.longRunPeakMi, prev + step);
}

type Sport = "swim" | "bike" | "run";
type Hard = "tempo" | "threshold" | "intervals";

type Cardio = {
  sport: Sport;
  dow: number;
  durationMin: number;
  long: boolean;
  intensity: DraftIntensity;
  details: Record<string, unknown>;
  ruleIds: RuleId[];
};

// Calendar and unit constants, not tunable thresholds.
const DAYS_PER_WEEK = 7;
const MIN_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
/** Easy minutes beyond the warm-up and cool-down minimums are split evenly between them. */
const WARMUP_COOLDOWN_PARTS = 2;
const PERCENT = 100;
const MONDAY = 1;
const KM_PER_MI = 1.609344;
const S_PER_MIN = 60;

/** Placement order: the most constrained sport first. */
const SPORTS: Sport[] = ["run", "bike", "swim"];
const DEFAULT_STRENGTH: StrengthTemplate[] = ["upperA", "lower", "upperB"];
const HARD: ReadonlySet<DraftIntensity> = new Set<DraftIntensity>(["tempo", "threshold", "intervals"]);
/** Quality types rotate by week index so consecutive build weeks differ. */
const RUN_QUALITY: Hard[] = ["tempo", "intervals"];
const BIKE_QUALITY: Hard[] = ["tempo", "threshold"];
const STRENGTH_TITLE: Record<StrengthTemplate, string> = { upperA: "Upper A", lower: "Lower", upperB: "Upper B" };
const KIND_ORDER: DraftKind[] = ["run", "bike", "swim", "strength", "lower_leg", "core", "mobility", "rest"];

/** Days apart on a weekly cycle, so Sunday and the next Monday count as adjacent. */
function circularGap(a: number, b: number): number {
  const g = Math.abs(a - b) % DAYS_PER_WEEK;
  return Math.min(g, DAYS_PER_WEEK - g);
}
const adjacent = (a: number, b: number) => circularGap(a, b) === 1;

function pushRule(ids: RuleId[], ...add: RuleId[]) {
  for (const id of add) if (!ids.includes(id)) ids.push(id);
}

/** All k-element subsets of xs, in lexicographic order. */
function combinations<T>(xs: T[], k: number): T[][] {
  if (k === 0) return [[]];
  const out: T[][] = [];
  xs.forEach((x, i) => {
    for (const rest of combinations(xs.slice(i + 1), k - 1)) out.push([x, ...rest]);
  });
  return out;
}

/** Lexicographic compare of score tuples (lower is better). */
function compareScores(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

function fmtDuration(min: number): string {
  if (min < MIN_PER_HOUR) return `${min} min`;
  const h = Math.floor(min / MIN_PER_HOUR);
  const m = min % MIN_PER_HOUR;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * The long session's share of a sport's minutes with n sessions: longShareOfTwo for two, else at
 * least 1/n; through build the long ride and long run grow toward longSharePeak.
 */
function longShareFor(n: number, sport: Sport, progress: number): number {
  const WT = RULES["week.template"].params;
  const base = n === 2 ? WT.longShareOfTwo : Math.max(WT.longShare, 1 / n);
  const peak = sport === "swim" ? base : WT.longSharePeak[sport];
  return Math.max(base, base + (peak - base) * progress);
}

/**
 * Rounds a sport's sessions to `step` minutes without going over their total: each is
 * floored to a step, then the leftover goes back one step at a time to the largest remainders
 * (the long session first on ties). A session shorter than one step is left as it is. The long
 * session ends up the longest.
 */
function roundSessions(xs: Cardio[], step: number) {
  const total = xs.reduce((t, c) => t + c.durationMin, 0);
  const rem = new Map(xs.filter((c) => c.durationMin >= step).map((c) => [c, c.durationMin % step]));
  for (const [c, r] of rem) c.durationMin -= r;
  let left = total - xs.reduce((t, c) => t + c.durationMin, 0);
  const order = [...rem.keys()].sort((a, b) => rem.get(b)! - rem.get(a)! || Number(b.long) - Number(a.long) || a.dow - b.dow);
  for (const c of order) {
    if (left < step) break;
    if (rem.get(c) === 0) continue;
    c.durationMin += step;
    left -= step;
  }
  const long = xs.find((c) => c.long);
  const top = xs.reduce<Cardio | undefined>((m, c) => (!m || c.durationMin > m.durationMin ? c : m), undefined);
  if (long && top && top !== long) [long.durationMin, top.durationMin] = [top.durationMin, long.durationMin];
}

/**
 * Add `extra` minutes to `targets` in order, each up to `maxEach`. Returns what did not fit.
 */
function spread(extra: number, targets: Cardio[], maxEach: number): number {
  let left = extra;
  for (const t of targets) {
    if (left <= 0) break;
    const room = Math.max(0, maxEach - t.durationMin);
    const add = Math.min(room, left);
    t.durationMin += add;
    left -= add;
  }
  return left;
}

export function assertMonday(weekStart: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(weekStart);
  if (!m) throw new RangeError(`not a YYYY-MM-DD date: ${weekStart}`);
  const [y, mo, d] = m.slice(1).map(Number);
  const ms = Date.UTC(y, mo - 1, d);
  if (new Date(ms).toISOString().slice(0, 10) !== weekStart) throw new RangeError(`invalid date: ${weekStart}`);
  if (new Date(ms).getUTCDay() !== MONDAY) throw new RangeError(`weekStart must be a Monday: ${weekStart}`);
}

/** pain.jointStatus: whether the Lower day may include plyometrics. */
export function plyoAllowedFor(status: PlanSettings["jointStatus"]): boolean {
  return status === "unrestricted" ? true : RULES["pain.jointStatus"].params[status].plyo;
}

export function buildWeek(input: BuildWeekInput): PlannedSessionDraft[] {
  const { weekStart, weekIndex, phase, recovery, targets, settings } = input;
  assertMonday(weekStart);
  const { restDow, longRideDow, longRunDow } = settings;
  if (new Set([restDow, longRideDow, longRunDow]).size !== 3) {
    throw new RangeError("long ride, long run and rest day must be three different days");
  }
  const restDows = new Set([restDow, settings.secondRestDow ?? restDow]);
  if (restDows.has(longRideDow) || restDows.has(longRunDow)) {
    throw new RangeError("a rest day can't be the long ride or long run day");
  }

  const WT = RULES["week.template"].params;
  const RUN = RULES["volume.run"].params;
  const { lowShare } = RULES["intensity.distribution"].params;
  const SPACING = RULES["concurrent.spacing"].params;
  const JOINT = RULES["pain.jointStatus"].params;
  const LL = RULES["lower_leg.block"].params;
  const RF = RULES["season.runFocus"].params;
  const focus = input.runFocus ?? null;
  // The block's own run rules apply through race week; the week after is a plain recovery week.
  const focusRuns = focus !== null && !focus.postRace;
  // season.runFocus: after the race, a full rest day, then no running for a few days.
  const sinceRace = focus?.postRace ? focus.daysSinceRace : null;
  const noRunDows = new Set<number>();
  if (sinceRace !== null) {
    for (let d = 0; d < DAYS_PER_WEEK; d++) {
      if (sinceRace + d <= RF.postRaceRestDays) restDows.add(d);
      if (sinceRace + d <= RF.postRaceNoRunDays) noRunDows.add(d);
    }
  }
  /** A focus week's run minutes before the recovery cut (the long run is sized from these). */
  const fullRunMin = (total: number) => (recovery && focusRuns ? total / focusRecoveryRunFactor() : total);
  const runPaceSecPerMi = settings.startRunSecPerMi ?? RULES["race.projection"].params.defaultRunSecPerMi;
  const recentMi = input.longestRunMiRecent ?? null;
  const longRunMi =
    focusRuns && focus.weeksBefore > 0 && recentMi !== null && recentMi > 0
      ? focusLongRunMi(recentMi, input.longRunWeeksAhead ?? 0, focus.weeksBefore)
      : null;

  const status = settings.jointStatus;
  const runAllowed = status === "restricted" ? JOINT.restricted.run : true;
  const plyoAllowed = plyoAllowedFor(status);
  const walkRun = weekIndex < RUN.walkRunWeeks;
  const taperLike = phase === "taper" || phase === "race";
  const buildLike = phase === "build" || phase === "peak";

  const days = Array.from({ length: DAYS_PER_WEEK }, (_, d) => d).filter((d) => !restDows.has(d));
  const progress = input.buildProgress ?? 0;
  const longDow: Record<Sport, number> = { run: longRunDow, bike: longRideDow, swim: longRunDow };
  if (noRunDows.has(longRunDow)) longDow.run = days.find((d) => !noRunDows.has(d)) ?? longRunDow;
  const minutes: Record<Sport, number> = {
    run: runAllowed ? targets.runMin : 0,
    bike: targets.bikeMin,
    swim: targets.swimMin,
  };

  // ---- 1. Split each sport's minutes into sessions -----------------------------------------
  const cardio: Cardio[] = [];
  const baseRules = (sport: Sport): RuleId[] => {
    const ids: RuleId[] = ["volume.split", "intensity.distribution", "week.template"];
    if (recovery) ids.push("season.recoveryWeek");
    if (taperLike) ids.push("season.phases");
    if (sport === "run" && walkRun) ids.push("volume.run");
    if (focusRuns) ids.push("season.runFocus");
    return ids;
  };

  for (const sport of SPORTS) {
    let total = minutes[sport];
    if (total <= 0) continue;
    const [lo, hi] = WT.sessionsPerWeek[sport];
    // A recovery week keeps the full week's session count, each session shorter: counting from its
    // cut total would drop a session and hand its minutes to the long one.
    const fullTotal = recovery ? total / RULES["season.recoveryWeek"].params.volumeFactor : total;
    let n = Math.min(hi, Math.max(lo, Math.round(fullTotal / WT.typicalSessionMin[sport])));
    let longMin = Math.round(total * longShareFor(n, sport, progress));
    if (focusRuns && sport === "run" && focus.weeksBefore === 0) {
      // Race week: no long run; the race is the week's long effort.
      n = Math.min(n, RF.runsPerWeek);
      longMin = Math.round(total / n);
    } else if (focusRuns && sport === "run" && longRunMi !== null) {
      // season.runFocus: the long run is set in miles; the other runs share what's left of the
      // week's minutes, each at least minRunMin.
      n = RF.runsPerWeek;
      longMin = Math.round((longRunMi * runPaceSecPerMi) / S_PER_MIN);
      total = Math.max(total, longMin + (n - 1) * RF.minRunMin);
    } else if (focusRuns && sport === "run") {
      // season.runFocus: 3 runs once there are enough minutes for each to be worthwhile; the long
      // run takes its share of the full week's running, so a recovery week cuts only the others.
      n = fullRunMin(total) >= RF.runsPerWeek * RF.minRunMin ? RF.runsPerWeek : Math.min(n, RF.runsPerWeek);
      const room = total - (n - 1) * RF.minRunMin;
      longMin = Math.max(Math.round(total * longShareFor(n, sport, progress)), Math.min(room, Math.round(fullRunMin(total) * RF.longRunMaxShare)));
    } else if (focusRuns) {
      // Maintenance swims and rides: the long one at most maintenanceMaxMin, the others at most
      // maintenanceEasyOfLong of it, so dropping a session doesn't grow the long one. What doesn't
      // fit is dropped, not moved.
      const m = sport as "swim" | "bike";
      const easyOfLong = RF.maintenanceEasyOfLong[m];
      n = Math.min(n, RF.maintenanceSessions);
      longMin = Math.min(RF.maintenanceMaxMin[m], Math.ceil(total / (1 + easyOfLong * (n - 1))));
      total = Math.min(total, longMin + (n - 1) * Math.floor(longMin * easyOfLong));
    }
    // The long swim goes on the least busy day away from the long run and long ride.
    if (sport === "swim") {
      const free = days.filter((d) => d !== longRunDow && d !== longRideDow);
      const load = (d: number) => cardio.filter((c) => c.dow === d).length;
      longDow.swim = free.reduce((a, b) => (load(b) < load(a) ? b : a), free[0] ?? longRunDow);
    }
    const long: Cardio = {
      sport,
      dow: longDow[sport],
      durationMin: longMin,
      long: true,
      intensity: "z2",
      details:
        sport === "run" && longRunMi !== null
          ? { long: true, longRunMi: { miles: longRunMi, paceSecPerMi: runPaceSecPerMi } }
          : { long: true },
      ruleIds: baseRules(sport),
    };
    cardio.push(long);

    // Place the other sessions on the days farthest from this sport's days, then the quietest.
    const placed: Cardio[] = [];
    const others = n - 1;
    for (let i = 0; i < others; i++) {
      const used = [long, ...placed].map((c) => c.dow);
      const runDays = cardio.filter((c) => c.sport === "run").map((c) => c.dow);
      let best: { d: number; score: number[] } | null = null;
      for (const d of days) {
        if (used.includes(d)) continue;
        if (sport === "run" && walkRun && runDays.some((r) => adjacent(r, d))) continue;
        if (sport === "run" && noRunDows.has(d)) continue;
        const gap = Math.min(...used.map((u) => circularGap(u, d)));
        const load = cardio.filter((c) => c.dow === d).length;
        // Swims are low impact: they go on the lightest day by minutes, then away from other swims.
        const minutesOn = cardio.filter((c) => c.dow === d).reduce((t, c) => t + c.durationMin, 0);
        const score = sport === "swim" ? [minutesOn, -gap, d] : [-gap, load, d];
        if (!best || compareScores(score, best.score) < 0) best = { d, score };
      }
      if (!best) break; // no legal day left (walk-run spacing): its minutes merge below
      const c: Cardio = { sport, dow: best.d, durationMin: 0, long: false, intensity: "z2", details: {}, ruleIds: baseRules(sport) };
      placed.push(c);
      cardio.push(c);
    }
    // Share the rest evenly, earliest days first for the remainder; never above the long session.
    const rest = total - longMin;
    placed.sort((a, b) => a.dow - b.dow);
    if (placed.length === 0) long.durationMin += rest;
    else {
      const each = Math.floor(rest / placed.length);
      placed.forEach((c, i) => (c.durationMin = each + (i < rest - each * placed.length ? 1 : 0)));
      const over = placed.reduce((t, c) => t + Math.max(0, c.durationMin - long.durationMin), 0);
      for (const c of placed) c.durationMin = Math.min(c.durationMin, long.durationMin);
      long.durationMin += over;
    }
  }

  const ofSport = (s: Sport) => cardio.filter((c) => c.sport === s);
  const longOf = (s: Sport) => cardio.find((c) => c.sport === s && c.long);

  // ---- 2. Single-run cap (Ruling 6, volume.run) ---------------------------------------------
  let runCap = Number.POSITIVE_INFINITY;
  const longRun = longOf("run");
  const lookback = input.longestRunMinLastLookback;
  // Walk-run sessions are mostly walking and follow their own progression; the cap (from a study of
  // continuous running sessions) applies once running is continuous.
  if (longRun && lookback !== null && lookback > 0 && !walkRun) {
    // One short jog never caps every run below a first session's length.
    const growth = focusRuns ? RF.longRunGrowthPct : RUN.longRunMaxIncreasePct;
    runCap = Math.max(RUN.longRunCapFloorMin, Math.floor(lookback * (1 + growth / PERCENT)));
    const runs = ofSport("run");
    let trimmed = 0;
    for (const r of runs) {
      // A mile-based long run follows its own step (season.runFocus).
      if (r.details.longRunMi) continue;
      if (r.durationMin > runCap) {
        trimmed += r.durationMin - runCap;
        r.durationMin = runCap;
        pushRule(r.ruleIds, "volume.run");
        if (focusRuns) pushRule(r.ruleIds, "season.runFocus");
      }
    }
    if (trimmed > 0) {
      // Move trimmed minutes to the other runs only while each stays within the cap.
      const dropped = spread(trimmed, runs.filter((r) => !r.long).sort((a, b) => a.dow - b.dow), runCap);
      longRun.details.longRunCap = {
        capMin: runCap,
        lookbackLongestMin: lookback,
        lookbackDays: RUN.longRunLookbackDays,
        trimmedMin: trimmed,
        movedMin: trimmed - dropped,
        droppedMin: dropped,
      };
      pushRule(longRun.ruleIds, "volume.run");
    }
  }

  // ---- 2a. season.runFocus: easy runs stay within easyRunMaxOfLong of the long run ----------
  if (focusRuns && longRun && focus.weeksBefore !== 0) {
    const most = Math.floor(longRun.durationMin * RF.easyRunMaxOfLong);
    for (const r of ofSport("run")) {
      if (r.long || r.durationMin <= most) continue;
      r.durationMin = most;
      pushRule(r.ruleIds, "season.runFocus");
    }
  }

  // ---- 2b. Long-swim cap (volume.swim): builds from recent swims, never moved to bike or run ----
  const longSwim = longOf("swim");
  const swimLookback = input.longestSwimMinLastLookback;
  if (longSwim && swimLookback !== undefined) {
    const SWIM = RULES["volume.swim"].params;
    // Whole rounding steps, so rounding (3b) can't lift a swim past it.
    const grown = Math.floor(((swimLookback ?? 0) + SWIM.longSwimStepMin) / WT.roundToMin) * WT.roundToMin;
    const swimCap = Math.min(SWIM.longSwimCapMin, Math.max(SWIM.longSwimFloorMin, grown));
    const swims = ofSport("swim");
    let trimmed = 0;
    for (const s of swims) {
      if (s.durationMin > swimCap) {
        trimmed += s.durationMin - swimCap;
        s.durationMin = swimCap;
        pushRule(s.ruleIds, "volume.swim");
      }
    }
    if (trimmed > 0) {
      const dropped = spread(trimmed, swims.filter((s) => !s.long).sort((a, b) => a.dow - b.dow), swimCap);
      longSwim.details.longSwimCap = { capMin: swimCap, lookbackLongestMin: swimLookback, trimmedMin: trimmed, movedMin: trimmed - dropped, droppedMin: dropped };
      pushRule(longSwim.ruleIds, "volume.swim");
    }
  }

  // ---- 3. Long-session bound: never more than round(sport total × its long share) ----------
  for (const sport of SPORTS) {
    const lg = longOf(sport);
    if (!lg) continue;
    // A focus long run is sized by season.runFocus and bounded by the single-run cap instead.
    if (focusRuns && sport === "run") continue;
    const n = ofSport(sport).length;
    const bound = Math.round(minutes[sport] * longShareFor(n, sport, progress));
    if (lg.durationMin > bound) {
      lg.details.longBound = { boundMin: bound, droppedMin: lg.durationMin - bound };
      lg.durationMin = bound;
      pushRule(lg.ruleIds, "week.template");
    }
  }

  // ---- 3b. Round swims and rides to week.template.roundToMin, never past a sport's total ----
  // Runs keep whole minutes: their 10% steps are smaller than a rounding step, so rounding them
  // down would freeze running.
  for (const sport of ["swim", "bike"] as const) roundSessions(ofSport(sport), WT.roundToMin);

  // season.runFocus race week and the week after: no run is a long run (the race is the long effort).
  if ((focusRuns && focus.weeksBefore === 0) || sinceRace !== null) {
    for (const r of ofSport("run")) {
      r.long = false;
      delete r.details.long;
    }
  }

  // ---- 4. Intensity -------------------------------------------------------------------------
  // A quality session keeps its full planned duration; only its hard block (details.hardMin)
  // counts against the (1 − lowShare) budget, and the rest is easy warm-up and cool-down.
  const totalEndurance = () => cardio.reduce((t, c) => t + c.durationMin, 0);
  const hardBudget = Math.floor((1 - lowShare) * totalEndurance());
  /** The sport's non-long session farthest from its long day; ties go to the earliest day. */
  const pickEasy = (s: Sport): Cardio | undefined => {
    const lg = longOf(s);
    return ofSport(s)
      .filter((c) => !c.long)
      .sort((a, b) => (lg ? circularGap(b.dow, lg.dow) - circularGap(a.dow, lg.dow) : 0) || a.dow - b.dow)[0];
  };

  const quality: { sport: Sport; type: Hard; label?: string; racePace?: number }[] = [];
  // season.runFocus: the week's quality run, never in a recovery week or while walk-running.
  const focusQuality = focusRuns && !recovery && !walkRun && status !== "restricted" ? focus.quality : null;
  const goalPace = settings.runRaceGoalSecPerMi ?? settings.startRunSecPerMi ?? RULES["race.projection"].params.defaultRunSecPerMi;
  // pain.jointStatus "restricted": no quality at all, so a tightening status never adds hard minutes.
  if (!recovery && status !== "restricted") {
    const pick = <T>(xs: T[]) => xs[weekIndex % xs.length];
    if (buildLike) {
      if (!walkRun) quality.push({ sport: "run", type: pick(RUN_QUALITY) });
      quality.push({ sport: "bike", type: pick(BIKE_QUALITY) });
    } else if (taperLike) {
      if (!walkRun) quality.push({ sport: "run", type: "intervals" });
      quality.push({ sport: "bike", type: pick(BIKE_QUALITY) }, { sport: "swim", type: "intervals" });
    } else if (phase === "base" && !walkRun) {
      if (focusQuality === "tempo") quality.push({ sport: "run", type: "tempo" });
      if (focusQuality === "racePace") quality.push({ sport: "run", type: "tempo", label: `at race pace (${paceText(goalPace)}/mi)`, racePace: goalPace });
      // With a quality run or time trial, strides go on the other easy run.
      const easyRuns = ofSport("run").filter((c) => !c.long);
      const r = focusQuality ? easyRuns.find((c) => c !== pickEasy("run")) : pickEasy("run");
      if (r) {
        r.details.strides = { reps: WT.strides.reps, seconds: WT.strides.seconds, note: "Strides at the end, easy jog between" };
        pushRule(r.ruleIds, "intensity.distribution");
      }
    }
  }

  let budgetLeft = hardBudget;
  // Taper shares the budget so every sport keeps a short quality block.
  const perSession = taperLike && quality.length ? Math.floor(hardBudget / quality.length) : hardBudget;
  for (const q of quality) {
    const c = pickEasy(q.sport);
    if (!c) continue;
    // The hard block never exceeds maxHardShareOfSession and always leaves room for the minimum
    // warm-up and cool-down.
    const hardMin = Math.min(
      budgetLeft,
      perSession,
      Math.floor(c.durationMin * WT.maxHardShareOfSession),
      c.durationMin - WT.minWarmUpMin - WT.minCoolDownMin,
    );
    if (hardMin < WT.qualityMinMin) continue;
    budgetLeft -= hardMin;
    c.intensity = q.type;
    // Easy minutes beyond the minimums are split evenly; the warm-up takes the odd minute.
    const spare = c.durationMin - hardMin - WT.minWarmUpMin - WT.minCoolDownMin;
    const coolDown = WT.minCoolDownMin + Math.floor(spare / WARMUP_COOLDOWN_PARTS);
    const warmUp = c.durationMin - hardMin - coolDown;
    const parts = [`${warmUp} min warm-up`, `${hardMin} min ${q.label ?? q.type}`, `${coolDown} min cool-down`];
    c.details.hardMin = hardMin;
    if (q.racePace !== undefined) c.details.racePace = { secPerMi: q.racePace };
    if (focusRuns && q.sport === "run") pushRule(c.ruleIds, "season.runFocus");
    c.details.structure = { warmUpMin: warmUp, hardMin, coolDownMin: coolDown };
    c.details.note = parts.join(" · ");
    pushRule(c.ruleIds, "intensity.distribution");
  }

  // season.runFocus time trial: a 5K run as fast as can be held evenly, between an easy warm-up
  // and cool-down. Its length is planned from the goal pace.
  if (focusQuality === "timeTrial") {
    const c = pickEasy("run");
    if (c) {
      const trialMin = Math.ceil(((RF.trialKm / KM_PER_MI) * goalPace) / S_PER_MIN);
      // Never longer than the week's long run, so the trial doesn't raise the next long-run cap:
      // the warm-up and cool-down shrink first, to trialMinEasyMin each.
      const longest = longOf("run")?.durationMin ?? Number.POSITIVE_INFINITY;
      const easy = Math.max(2 * RF.trialMinEasyMin, Math.min(RF.trialWarmUpMin + RF.trialCoolDownMin, longest - trialMin));
      const coolDown = Math.max(RF.trialMinEasyMin, Math.min(RF.trialCoolDownMin, Math.floor(easy / 2)));
      const warmUp = easy - coolDown;
      c.durationMin = warmUp + trialMin + coolDown;
      c.intensity = "threshold";
      c.details.timeTrial = { km: RF.trialKm, warmUpMin: warmUp, coolDownMin: coolDown };
      c.details.note = `${warmUp} min easy warm-up · ${RF.trialKm}K as fast as you can hold evenly · ${coolDown} min easy cool-down. Log the ${RF.trialKm}K time: it sets your race pace.`;
      pushRule(c.ruleIds, "season.runFocus");
    }
  }

  // Walk-run intervals, from the final durations.
  if (walkRun) {
    const w = WT.walkRun;
    const planRun = w.startRunMin + Math.floor(weekIndex / w.everyWeeks) * w.stepRunMin;
    for (const r of ofSport("run")) {
      let runMin = planRun;
      let walkMin = w.walkMin;
      if (runMin + walkMin > r.durationMin) {
        // Not even one full cycle fits: shorten the cycle to the session, walking first.
        walkMin = Math.min(w.walkMin, r.durationMin);
        runMin = r.durationMin - walkMin;
      }
      const reps = Math.floor(r.durationMin / (runMin + walkMin));
      r.details.intervals = { runMin, walkMin, reps };
      const extraWalk = r.durationMin - reps * (runMin + walkMin);
      if (extraWalk > 0) r.details.extraWalkMin = extraWalk;
    }
  }

  // ---- Race week (season.raceWeek): race day, a shakeout the day before, nothing after ------
  const RW = RULES["season.raceWeek"].params;
  const raceGap = Math.round((Date.parse(`${settings.raceDate}T00:00:00Z`) - Date.parse(`${weekStart}T00:00:00Z`)) / (HOURS_PER_DAY * 3_600_000));
  const focusRaceDow = focusRuns ? focus.raceDow : null;
  const raceDow = phase === "race" && raceGap >= 0 && raceGap < DAYS_PER_WEEK ? raceGap : focusRaceDow;
  if (raceDow !== null) {
    const eve = cardio
      .filter((c) => c.dow === raceDow - 1)
      .sort((a, b) => KIND_ORDER.indexOf(a.sport) - KIND_ORDER.indexOf(b.sport))[0];
    for (const c of cardio) if (c.dow >= raceDow - 1 && c !== eve) c.durationMin = 0;
    if (eve) {
      eve.durationMin = Math.min(eve.durationMin, RW.shakeoutMin);
      eve.long = false;
      eve.intensity = "z2";
      eve.details = { shakeout: true };
      pushRule(eve.ruleIds, "season.raceWeek");
    }
  }

  // Drop anything trimmed to nothing.
  const sessions = cardio.filter((c) => c.durationMin > 0);

  // Swim sets (week.swimSets) for easy and long swims, from the final durations. Quality swims keep
  // their own structure and a race-eve shakeout stays plain.
  const pace = settings.startSwimSecPer100Yd ?? RULES["race.projection"].params.defaultSwimSecPer100Yd;
  const setSwims = sessions.filter((c) => c.sport === "swim" && !HARD.has(c.intensity) && !c.details.shakeout).sort((a, b) => a.dow - b.dow);
  let drillIndex = weekIndex;
  for (const c of setSwims) {
    const sets = planSwimSets({
      durationMin: c.durationMin,
      long: c.long,
      weekIndex,
      recovery,
      drillIndex: c.long ? 0 : drillIndex++,
      poolLengthM: settings.poolLengthM,
      poolUnit: settings.poolUnit,
      secPer100Yd: pace,
      nonstopBaselineMin: input.longestNonstopSwimMin ?? null,
    });
    if (!sets) continue;
    c.details.swimSets = sets;
    pushRule(c.ruleIds, "week.swimSets");
  }

  if (!runAllowed && targets.runMin > 0) {
    // pain.jointStatus "restricted": running is paused and its minutes are not reallocated.
    const first = [...sessions].sort(
      (a, b) => a.dow - b.dow || KIND_ORDER.indexOf(a.sport) - KIND_ORDER.indexOf(b.sport),
    )[0];
    if (first) {
      const paused = `Running paused (joint status: ${status})`;
      first.details.note = first.details.note ? `${paused} · ${String(first.details.note)}` : paused;
      pushRule(first.ruleIds, "pain.jointStatus");
    }
  }

  // ---- 5. Strength days ---------------------------------------------------------------------
  const keyRunDays = new Set(sessions.filter((c) => c.sport === "run" && (c.long || HARD.has(c.intensity))).map((c) => c.dow));
  const hardCardioDays = new Set(sessions.filter((c) => c.long || HARD.has(c.intensity)).map((c) => c.dow));
  // concurrent.spacing: no Lower day within noLowerDayWithinHoursBeforeKeyRun before a key run.
  const spacingDays = Math.ceil(SPACING.noLowerDayWithinHoursBeforeKeyRun / HOURS_PER_DAY);
  const tooCloseBeforeKeyRun = (d: number) =>
    [...keyRunDays].some((k) => {
      const ahead = (k - d + DAYS_PER_WEEK) % DAYS_PER_WEEK;
      return ahead >= 1 && ahead <= spacingDays;
    });
  // Race week: lifting only before the last noLiftDaysBefore days, and no lower-body day.
  const liftDays = raceDow === null ? days : days.filter((d) => d < raceDow - RW.noLiftDaysBefore);
  const templates = (input.strengthDays ?? DEFAULT_STRENGTH)
    .filter((t) => raceDow === null || t !== "lower")
    .slice(0, raceDow === null ? undefined : Math.ceil(liftDays.length / 2));
  let strengthPlan: { dow: number; template: StrengthTemplate }[] = [];
  if (templates.length) {
    let best: { combo: number[]; score: number[] } | null = null;
    for (const combo of combinations(liftDays, templates.length)) {
      if (combo.some((d, i) => templates[i] === "lower" && tooCloseBeforeKeyRun(d))) continue;
      const pairs = combinations(combo, 2).filter(([a, b]) => adjacent(a, b)).length;
      const onLongRun = combo.filter((d) => d === longRunDow).length;
      const onLongRide = combo.filter((d) => d === longRideDow).length;
      const onHard = combo.filter((d) => hardCardioDays.has(d)).length;
      const score = [pairs, onLongRun, onLongRide, onHard];
      if (!best || compareScores(score, best.score) < 0) best = { combo, score };
    }
    if (!best) throw new Error("no strength layout keeps the Lower day away from key runs");
    strengthPlan = best.combo.map((dow, i) => ({ dow, template: templates[i] }));
  }
  const strengthDows = new Set(strengthPlan.map((s) => s.dow));

  // ---- 6. Core on strength days (upper days first) ------------------------------------------
  const coreDows = new Set(
    [...strengthPlan]
      .sort((a, b) => Number(a.template === "lower") - Number(b.template === "lower") || a.dow - b.dow)
      .slice(0, WT.coreSessionsPerWeek)
      .map((s) => s.dow),
  );

  // ---- 7. Lower-leg blocks: non-consecutive, away from the day before a key run -------------
  const upperDows = new Set(strengthPlan.filter((s) => s.template !== "lower").map((s) => s.dow));
  let llBest: { combo: number[]; score: number[] } | null = null;
  const llCount = raceDow === null ? LL.sessionsPerWeek : Math.min(LL.sessionsPerWeek, Math.ceil(liftDays.length / 2));
  for (const combo of combinations(liftDays, llCount)) {
    if (combinations(combo, 2).some(([a, b]) => adjacent(a, b))) continue;
    const beforeKey = combo.filter(tooCloseBeforeKeyRun).length;
    const offUpper = combo.filter((d) => !upperDows.has(d)).length;
    const score = [beforeKey, offUpper];
    if (!llBest || compareScores(score, llBest.score) < 0) llBest = { combo, score };
  }
  if (!llBest) throw new Error("no non-consecutive days left for the lower-leg blocks");
  const lowerLegDows = new Set(llBest.combo);

  // ---- 8. Assemble per day ------------------------------------------------------------------
  const twoWindows = settings.windows.length > 1;
  const out: PlannedSessionDraft[] = [];
  for (let dow = 0; dow < DAYS_PER_WEEK; dow++) {
    const localDate = addDays(weekStart, dow);
    if (dow === raceDow && focusRaceDow !== null) {
      const raceMin = Math.round((RF.raceMi * goalPace) / S_PER_MIN);
      out.push({
        localDate,
        slot: 0,
        kind: "run",
        title: `Half marathon ${fmtDuration(raceMin)}`,
        durationMin: raceMin,
        intensity: "tempo",
        details: {
          race: true,
          runRace: { distanceMi: RF.raceMi, goalSecPerMi: goalPace },
          note: `${RF.raceMi} mi at ${paceText(goalPace)}/mi. Start a little slower for the first 2 miles, then settle in.`,
        },
        ruleIds: ["season.runFocus", "season.raceWeek"],
      });
      continue;
    }
    if (dow === raceDow) {
      out.push({ localDate, slot: 0, kind: "rest", title: "Race Day", durationMin: 0, intensity: "easy", details: { race: true }, ruleIds: ["season.raceWeek"] });
      continue;
    }
    if (restDows.has(dow) || (raceDow !== null && dow > raceDow)) {
      out.push({ localDate, slot: 0, kind: "rest", title: "Rest", durationMin: 0, intensity: "easy", details: {}, ruleIds: ["week.template"] });
      continue;
    }
    const day: Omit<PlannedSessionDraft, "localDate" | "slot">[] = [];
    const dayCardio = sessions
      .filter((c) => c.dow === dow)
      .sort((a, b) => KIND_ORDER.indexOf(a.sport) - KIND_ORDER.indexOf(b.sport));
    for (const c of dayCardio) {
      day.push({
        kind: c.sport,
        title: cardioTitle(c),
        durationMin: c.durationMin,
        intensity: c.intensity,
        details: { ...c.details, window: c.sport === "swim" && c.long && twoWindows ? 1 : 0 },
        ruleIds: [...c.ruleIds],
      });
    }
    const st = strengthPlan.find((s) => s.dow === dow);
    let liftWindow = 0;
    if (st) {
      const ids: RuleId[] = ["strength.frequency", "week.template"];
      const details: Record<string, unknown> = { template: st.template };
      if (st.template === "lower") {
        pushRule(ids, "concurrent.spacing", "pain.jointStatus");
        if (plyoAllowed) details.plyo = true;
      }
      if (dayCardio.length) {
        pushRule(ids, "concurrent.spacing");
        if (twoWindows) liftWindow = 1;
        else details.note = `Separate cardio and lifting by at least ${SPACING.minHoursBetweenHardCardioAndLift} h`;
      }
      details.window = liftWindow;
      day.push({ kind: "strength", title: STRENGTH_TITLE[st.template], durationMin: WT.strengthMin, intensity: "strength", details, ruleIds: ids });
    }
    if (lowerLegDows.has(dow)) {
      day.push({ kind: "lower_leg", title: "Lower-leg block", durationMin: WT.lowerLegMin, intensity: "easy", details: { window: liftWindow }, ruleIds: ["lower_leg.block"] });
    }
    if (coreDows.has(dow) && strengthDows.has(dow)) {
      day.push({ kind: "core", title: "Core", durationMin: WT.coreMin, intensity: "easy", details: { window: liftWindow }, ruleIds: ["week.template"] });
    }
    day.forEach((x, slot) => out.push({ localDate, slot, ...x }));
  }
  return out;
}

/** Seconds per mile as m:ss. */
function paceText(s: number): string {
  return `${Math.floor(s / S_PER_MIN)}:${String(Math.round(s % S_PER_MIN)).padStart(2, "0")}`;
}

function cardioTitle(c: Cardio): string {
  const dur = fmtDuration(c.durationMin);
  if (c.details.timeTrial) return `5K time trial ${dur}`;
  if (c.details.racePace) return `Race-pace run ${dur}`;
  const lr = c.details.longRunMi as { miles: number } | undefined;
  if (lr) return `Long run ${lr.miles} mi`;
  const iv = c.details.intervals as { runMin: number; walkMin: number; reps: number } | undefined;
  if (c.sport === "run" && iv) {
    return `${c.long ? "Long walk-run" : "Walk-run"} ${dur} · ${iv.reps}×(${iv.runMin} run/${iv.walkMin} walk)`;
  }
  const noun = { swim: "swim", bike: "ride", run: "run" }[c.sport];
  switch (c.intensity) {
    case "tempo":
      return `Tempo ${noun} ${dur}`;
    case "threshold":
      return `Threshold ${noun} ${dur}`;
    case "intervals":
      return `${noun[0].toUpperCase()}${noun.slice(1)} intervals ${dur}`;
    default:
      if (c.long) return `Long ${noun} ${dur}`;
      return `Easy ${noun} ${dur}${c.details.strides ? " + strides" : ""}`;
  }
}
