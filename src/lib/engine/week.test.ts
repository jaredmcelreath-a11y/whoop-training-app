import { describe, it, expect } from "vitest";
import { RULES } from "@/lib/engine/rules/catalog";
import type { Phase, WeeklyTargets } from "@/lib/engine/season";
import { buildWeek, focusLongRunMi, type BuildWeekInput, type PlannedSessionDraft } from "@/lib/engine/week";
import type { PlanSettings } from "@/lib/plan/settings";

// Invented settings and dates only.
const SETTINGS: PlanSettings = {
  raceDate: "2027-09-12",
  seasonStart: "2026-11-02",
  windows: [
    { start: "06:00", end: "08:00" },
    { start: "12:00", end: "13:00" },
  ],
  longRideDow: 5,
  longRunDow: 6,
  restDow: 0,
  secondRestDow: null,
  jointStatus: "caution",
  poolLengthM: 25,
  wakeTime: null,
  painSide: null,
  poolUnit: "yd", startSwimSecPer100Yd: null, startRunSecPerMi: null, startBikeMph: null, goalSec: null, painMonitoring: true, liftsSince: null, runRaceDate: null, runRaceGoalSecPerMi: null, raceWetsuit: false,
  planKind: "triathlon",
};

const WEEK = "2026-11-16"; // a Monday
const LOW_SHARE = RULES["intensity.distribution"].params.lowShare;
const RUN = RULES["volume.run"].params;
const WT = RULES["week.template"].params;
const HARD = new Set(["tempo", "threshold", "intervals"]);
const ENDURANCE = new Set(["swim", "bike", "run"]);
/** Days before a key run that the Lower day must avoid (concurrent.spacing, hours → days). */
const SPACING_DAYS = Math.ceil(RULES["concurrent.spacing"].params.noLowerDayWithinHoursBeforeKeyRun / 24);

type Scenario = { name: string; weekIndex: number; phase: Phase; recovery: boolean; targets: WeeklyTargets };

const SCENARIOS: Scenario[] = [
  { name: "walk-run base", weekIndex: 2, phase: "base", recovery: false, targets: { enduranceMin: 330, runMin: 50, swimMin: 93, bikeMin: 187 } },
  { name: "base", weekIndex: 12, phase: "base", recovery: false, targets: { enduranceMin: 420, runMin: 120, swimMin: 105, bikeMin: 195 } },
  { name: "build", weekIndex: 30, phase: "build", recovery: false, targets: { enduranceMin: 600, runMin: 180, swimMin: 150, bikeMin: 270 } },
  { name: "recovery", weekIndex: 31, phase: "build", recovery: true, targets: { enduranceMin: 420, runMin: 126, swimMin: 105, bikeMin: 189 } },
  { name: "peak", weekIndex: 40, phase: "peak", recovery: false, targets: { enduranceMin: 660, runMin: 198, swimMin: 165, bikeMin: 297 } },
  { name: "taper", weekIndex: 46, phase: "taper", recovery: false, targets: { enduranceMin: 330, runMin: 99, swimMin: 83, bikeMin: 148 } },
];

function input(s: Scenario, over: Partial<BuildWeekInput> = {}, settings: Partial<PlanSettings> = {}): BuildWeekInput {
  return {
    weekStart: WEEK,
    weekIndex: s.weekIndex,
    phase: s.phase,
    recovery: s.recovery,
    targets: s.targets,
    settings: { ...SETTINGS, ...settings },
    longestRunMinLastLookback: null,
    ...over,
  };
}

const byName = (n: string) => SCENARIOS.find((s) => s.name === n)!;
const addDaysIso = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dow = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
const adjacent = (a: number, b: number) => Math.abs(a - b) === 1 || Math.abs(a - b) === 6;
const sum = (xs: PlannedSessionDraft[]) => xs.reduce((t, x) => t + x.durationMin, 0);
const ofKind = (w: PlannedSessionDraft[], k: string) => w.filter((x) => x.kind === k);
const strength = (w: PlannedSessionDraft[]) => ofKind(w, "strength");
const templateOf = (x: PlannedSessionDraft) => x.details.template as string;

function keyRunDows(w: PlannedSessionDraft[]): Set<number> {
  return new Set(ofKind(w, "run").filter((r) => r.details.long || HARD.has(r.intensity)).map((r) => dow(r.localDate)));
}

/** True when the Lower day falls within SPACING_DAYS before any key run (weekly cycle). */
function lowerTooClose(w: PlannedSessionDraft[], lowerDow: number): boolean {
  return [...keyRunDows(w)].some((k) => {
    const ahead = (k - lowerDow + 7) % 7;
    return ahead >= 1 && ahead <= SPACING_DAYS;
  });
}

/** Hard minutes: only the hard block of a quality session counts; everything else is easy. */
function hardMinutes(xs: PlannedSessionDraft[]): number {
  return xs.filter((x) => HARD.has(x.intensity)).reduce((t, x) => t + Number(x.details.hardMin), 0);
}

/** week.template: the long session's share with n sessions of a sport. */
const longShareFor = (n: number, sport: string, progress = 0) => {
  const base = n === 2 ? WT.longShareOfTwo : Math.max(WT.longShare, 1 / n);
  const peak = (WT.longSharePeak as Record<string, number>)[sport] ?? base;
  return Math.max(base, base + (peak - base) * progress);
};

const sportTarget = (t: WeeklyTargets, k: string) => (k === "swim" ? t.swimMin : k === "bike" ? t.bikeMin : t.runMin);

/** Invariants that must hold for any settings and any phase. */
function checkInvariants(w: PlannedSessionDraft[], inp: BuildWeekInput) {
  const s = inp.settings;
  const label = `${JSON.stringify({ r: s.restDow, ride: s.longRideDow, run: s.longRunDow, j: s.jointStatus, i: inp.weekIndex, p: inp.phase })}`;

  // Sorted by (localDate, slot), unique keys.
  const keys = w.map((x) => `${x.localDate}#${String(x.slot).padStart(2, "0")}`);
  expect([...keys].sort(), label).toEqual(keys);
  expect(new Set(keys).size, label).toBe(keys.length);

  // Rest day: exactly one rest session and nothing else.
  const onRest = w.filter((x) => dow(x.localDate) === s.restDow);
  expect(onRest.map((x) => x.kind), label).toEqual(["rest"]);
  expect(ofKind(w, "rest"), label).toHaveLength(1);

  // Strength: 3 sessions, chronological order Upper A, Lower, Upper B.
  expect(strength(w).map(templateOf), label).toEqual(["upperA", "lower", "upperB"]);

  // Lower is never within the spacing window before the long run or a hard run.
  const lower = strength(w).find((x) => templateOf(x) === "lower")!;
  expect(lowerTooClose(w, dow(lower.localDate)), label).toBe(false);

  // Each sport's long session is within its share of the target (rounding may add under a step),
  // is the longest of its sport, and the sport's sessions never add up past its target.
  for (const k of ["swim", "bike", "run"]) {
    const xs = ofKind(w, k);
    if (!xs.length) continue;
    const long = xs.find((x) => x.details.long)!;
    const bound = Math.round(sportTarget(inp.targets, k) * longShareFor(xs.length, k, inp.buildProgress ?? 0));
    expect(long.durationMin, `${label} ${k}`).toBeLessThan(bound + WT.roundToMin);
    for (const x of xs) expect(x.durationMin, `${label} ${k}`).toBeLessThanOrEqual(long.durationMin);
    expect(sum(xs), `${label} ${k}`).toBeLessThanOrEqual(sportTarget(inp.targets, k));
  }

  // Walk-run reps always fit the session.
  for (const r of ofKind(w, "run")) {
    const iv = r.details.intervals as { runMin: number; walkMin: number; reps: number } | undefined;
    if (iv) expect(iv.reps * (iv.runMin + iv.walkMin), label).toBeLessThanOrEqual(r.durationMin);
  }

  // Lower-leg blocks: sessionsPerWeek, never on consecutive days.
  const ll = ofKind(w, "lower_leg").map((x) => dow(x.localDate));
  expect(ll, label).toHaveLength(RULES["lower_leg.block"].params.sessionsPerWeek);
  for (let i = 0; i < ll.length; i++) for (let j = i + 1; j < ll.length; j++) expect(adjacent(ll[i], ll[j]), label).toBe(false);

  // Core on two strength days.
  const strengthDates = new Set(strength(w).map((x) => x.localDate));
  const core = ofKind(w, "core");
  expect(core, label).toHaveLength(WT.coreSessionsPerWeek);
  for (const c of core) expect(strengthDates.has(c.localDate), label).toBe(true);

  // Rule ids.
  for (const x of w) {
    expect(x.ruleIds.length, `${label} ${x.title}`).toBeGreaterThan(0);
    for (const id of x.ruleIds) expect(Object.keys(RULES), `${label} ${id}`).toContain(id);
  }

  // Intensity distribution: only hardMin counts as hard.
  const end = w.filter((x) => ENDURANCE.has(x.kind));
  expect(hardMinutes(end) / sum(end), label).toBeLessThanOrEqual(1 - LOW_SHARE);
  expect(1 - hardMinutes(end) / sum(end), label).toBeGreaterThanOrEqual(0.75);
  for (const x of end.filter((y) => HARD.has(y.intensity))) {
    const st = x.details.structure as { warmUpMin: number; hardMin: number; coolDownMin: number };
    expect(Number(x.details.hardMin), label).toBeGreaterThanOrEqual(WT.qualityMinMin);
    expect(st.hardMin, label).toBe(x.details.hardMin);
    expect(st.hardMin, label).toBeLessThanOrEqual(x.durationMin * WT.maxHardShareOfSession);
    expect(st.warmUpMin, label).toBeGreaterThanOrEqual(WT.minWarmUpMin);
    expect(st.coolDownMin, label).toBeGreaterThanOrEqual(WT.minCoolDownMin);
    expect(st.warmUpMin, label).toBeGreaterThanOrEqual(st.coolDownMin);
    expect(st.warmUpMin + st.hardMin + st.coolDownMin, label).toBe(x.durationMin);
  }
  if (s.jointStatus === "restricted") expect(end.filter((x) => HARD.has(x.intensity)), label).toHaveLength(0);

  // Walk-run weeks: never back-to-back run days (circular, so the next week's pattern holds too).
  if (inp.weekIndex < RUN.walkRunWeeks) {
    const runDays = ofKind(w, "run").map((x) => dow(x.localDate));
    for (let i = 0; i < runDays.length; i++)
      for (let j = i + 1; j < runDays.length; j++) expect(adjacent(runDays[i], runDays[j]), label).toBe(false);
  }

  // Plyo flag only on the Lower day, and only when unrestricted.
  for (const x of w) if (x !== lower) expect(x.details.plyo, label).toBeUndefined();
  expect(lower.details.plyo === true, label).toBe(s.jointStatus === "unrestricted");
}

describe("buildWeek", () => {
  it("a second rest day is a Rest row with nothing else on it, and the week's minutes still fit", () => {
    for (const sc of SCENARIOS) {
      const w = buildWeek(input(sc, {}, { secondRestDow: 3 }));
      const thu = w.filter((s) => dow(s.localDate) === 3);
      expect(thu.map((s) => s.kind), sc.name).toEqual(["rest"]);
      expect(Math.abs(sum(ofKind(w, "bike")) - sc.targets.bikeMin), sc.name).toBeLessThanOrEqual(5);
      expect(w.filter((s) => s.kind === "strength"), sc.name).toHaveLength(3);
    }
    expect(() => buildWeek(input(byName("base"), {}, { secondRestDow: SETTINGS.longRideDow }))).toThrow(RangeError);
  });

  it("minutes per sport sum to the targets within 5 minutes", () => {
    for (const sc of SCENARIOS) {
      const w = buildWeek(input(sc));
      expect(Math.abs(sum(ofKind(w, "swim")) - sc.targets.swimMin), sc.name).toBeLessThanOrEqual(5);
      expect(Math.abs(sum(ofKind(w, "bike")) - sc.targets.bikeMin), sc.name).toBeLessThanOrEqual(5);
      expect(Math.abs(sum(ofKind(w, "run")) - sc.targets.runMin), sc.name).toBeLessThanOrEqual(5);
    }
  });

  it("keeps at least 75% (and lowShare) of endurance minutes in z1/z2", () => {
    // Easy = every endurance minute outside a quality session's hard block (details.hardMin).
    for (const sc of SCENARIOS) {
      const end = buildWeek(input(sc)).filter((x) => ENDURANCE.has(x.kind));
      const easyShare = 1 - hardMinutes(end) / sum(end);
      expect(easyShare, sc.name).toBeGreaterThanOrEqual(0.75);
      expect(easyShare, sc.name).toBeGreaterThanOrEqual(LOW_SHARE);
    }
  });

  it("places exactly 3 strength sessions in the order Upper A, Lower, Upper B", () => {
    for (const sc of SCENARIOS) {
      const w = buildWeek(input(sc));
      expect(strength(w).map(templateOf), sc.name).toEqual(["upperA", "lower", "upperB"]);
      expect(strength(w).map((x) => x.title), sc.name).toEqual(["Upper A", "Lower", "Upper B"]);
      expect(new Set(strength(w).map((x) => x.localDate)).size, sc.name).toBe(3);
    }
  });

  it("never puts the Lower day the day before the long run or a hard run", () => {
    for (const sc of SCENARIOS) {
      const w = buildWeek(input(sc));
      const lower = strength(w).find((x) => templateOf(x) === "lower")!;
      expect(lowerTooClose(w, dow(lower.localDate)), sc.name).toBe(false);
      expect(lower.ruleIds).toContain("concurrent.spacing");
    }
  });

  it("puts only a rest session on the rest day", () => {
    for (const sc of SCENARIOS) {
      const w = buildWeek(input(sc));
      const onRest = w.filter((x) => dow(x.localDate) === SETTINGS.restDow);
      expect(onRest.map((x) => x.kind), sc.name).toEqual(["rest"]);
    }
  });

  it("places 2 lower-leg blocks on non-consecutive days", () => {
    for (const sc of SCENARIOS) {
      const ll = ofKind(buildWeek(input(sc)), "lower_leg");
      expect(ll, sc.name).toHaveLength(2);
      expect(adjacent(dow(ll[0].localDate), dow(ll[1].localDate)), sc.name).toBe(false);
      for (const x of ll) expect(x.ruleIds).toContain("lower_leg.block");
    }
  });

  it("joint status caution gives no plyo; unrestricted allows it on the Lower day", () => {
    const caution = buildWeek(input(byName("build")));
    expect(caution.some((x) => x.details.plyo)).toBe(false);
    const free = buildWeek(input(byName("build"), {}, { jointStatus: "unrestricted" }));
    const plyo = free.filter((x) => x.details.plyo === true);
    expect(plyo).toHaveLength(1);
    expect(plyo[0].details.template).toBe("lower");
    expect(plyo[0].ruleIds).toContain("pain.jointStatus");
  });

  it("a recovery week has no tempo, threshold or intervals sessions", () => {
    const w = buildWeek(input(byName("recovery")));
    expect(w.filter((x) => HARD.has(x.intensity))).toEqual([]);
    for (const x of w.filter((y) => ENDURANCE.has(y.kind))) expect(x.ruleIds).toContain("season.recoveryWeek");
  });

  it("every draft has at least one rule id and every id exists in RULES", () => {
    for (const sc of SCENARIOS) {
      for (const x of buildWeek(input(sc))) {
        expect(x.ruleIds.length, x.title).toBeGreaterThan(0);
        for (const id of x.ruleIds) expect(Object.keys(RULES)).toContain(id);
      }
    }
  });

  it("long ride on longRideDow, long run on longRunDow", () => {
    const w = buildWeek(input(byName("build")));
    const longRide = ofKind(w, "bike").filter((x) => x.details.long);
    const longRun = ofKind(w, "run").filter((x) => x.details.long);
    expect(longRide.map((x) => dow(x.localDate))).toEqual([SETTINGS.longRideDow]);
    expect(longRun.map((x) => dow(x.localDate))).toEqual([SETTINGS.longRunDow]);
    // The long session is the sport's longest.
    for (const k of ["bike", "run", "swim"]) {
      const xs = ofKind(w, k);
      const long = xs.find((x) => x.details.long)!;
      expect(Math.max(...xs.map((x) => x.durationMin))).toBe(long.durationMin);
    }
  });

  it("sessions per sport stay inside the template's ranges", () => {
    for (const sc of SCENARIOS) {
      const w = buildWeek(input(sc));
      for (const k of ["swim", "bike", "run"] as const) {
        const [lo, hi] = WT.sessionsPerWeek[k];
        expect(ofKind(w, k).length, `${sc.name} ${k}`).toBeGreaterThanOrEqual(lo);
        expect(ofKind(w, k).length, `${sc.name} ${k}`).toBeLessThanOrEqual(hi);
      }
    }
  });

  it("walk-run weeks use progressing intervals and continuous runs after", () => {
    const at = (weekIndex: number) =>
      ofKind(buildWeek(input({ ...byName("walk-run base"), weekIndex })), "run");
    const expectedRun = (i: number) => WT.walkRun.startRunMin + Math.floor(i / WT.walkRun.everyWeeks) * WT.walkRun.stepRunMin;

    const first = at(0);
    for (const r of first) {
      const iv = r.details.intervals as { runMin: number; walkMin: number; reps: number };
      expect(iv.runMin).toBe(expectedRun(0));
      expect(iv.walkMin).toBe(WT.walkRun.walkMin);
      expect(iv.reps * (iv.runMin + iv.walkMin)).toBeLessThanOrEqual(r.durationMin);
      expect(r.title).toMatch(/^(Long walk-run|Walk-run) \d+ min · \d+×\(\d+ run\/\d+ walk\)$/);
      expect(r.ruleIds).toContain("volume.run");
    }
    const last = at(RUN.walkRunWeeks - 1);
    const lastIv = last[0].details.intervals as { runMin: number };
    expect(lastIv.runMin).toBe(expectedRun(RUN.walkRunWeeks - 1));
    expect(lastIv.runMin).toBeGreaterThan((first[0].details.intervals as { runMin: number }).runMin);

    for (const r of at(RUN.walkRunWeeks)) expect(r.details.intervals).toBeUndefined();
  });

  it("base weeks are z2 only, with strides as a note on one easy run after walk-run", () => {
    const w = buildWeek(input(byName("base")));
    for (const x of w.filter((y) => ENDURANCE.has(y.kind))) expect(x.intensity).toBe("z2");
    const strides = w.filter((x) => x.details.strides);
    expect(strides).toHaveLength(1);
    expect(strides[0].kind).toBe("run");
    expect(strides[0].details.long).toBeFalsy();

    const walk = buildWeek(input(byName("walk-run base")));
    expect(walk.some((x) => x.details.strides)).toBe(false);
  });

  it("build weeks have at most one quality bike and one quality run", () => {
    for (const name of ["build", "peak"]) {
      const w = buildWeek(input(byName(name)));
      const hardBike = ofKind(w, "bike").filter((x) => HARD.has(x.intensity));
      const hardRun = ofKind(w, "run").filter((x) => HARD.has(x.intensity));
      expect(hardBike, name).toHaveLength(1);
      expect(hardRun, name).toHaveLength(1);
      expect(["tempo", "threshold"]).toContain(hardBike[0].intensity);
      expect(ofKind(w, "swim").filter((x) => HARD.has(x.intensity)), name).toHaveLength(0);
      expect(hardRun[0].details.long).toBeFalsy();
    }
  });

  it("taper keeps one short quality session per sport", () => {
    const w = buildWeek(input(byName("taper")));
    for (const k of ["swim", "bike", "run"]) {
      const hard = ofKind(w, k).filter((x) => HARD.has(x.intensity));
      expect(hard, k).toHaveLength(1);
      expect(hard[0].ruleIds).toContain("season.phases");
    }
  });

  it("caps the long swim a step above the longest recent swim, leaving bike and run alone", () => {
    const SWIM = RULES["volume.swim"].params;
    const sc = byName("build");
    const uncapped = buildWeek(input(sc));
    const w = buildWeek(input(sc, { longestSwimMinLastLookback: 27 }));
    const swims = ofKind(w, "swim");
    const long = swims.find((x) => x.details.long)!;
    expect(long.durationMin).toBe(SWIM.longSwimFloorMin);
    for (const s of swims) expect(s.durationMin).toBeLessThanOrEqual(long.durationMin);
    expect(long.ruleIds).toContain("volume.swim");
    expect((long.details.longSwimCap as { droppedMin: number }).droppedMin).toBeGreaterThan(0);
    for (const k of ["bike", "run"]) expect(ofKind(w, k).map((x) => x.durationMin), k).toEqual(ofKind(uncapped, k).map((x) => x.durationMin));

    const grown = ofKind(buildWeek(input(sc, { longestSwimMinLastLookback: 40 })), "swim").find((x) => x.details.long)!;
    expect(grown.durationMin).toBe(40 + SWIM.longSwimStepMin);
    const none = ofKind(buildWeek(input(sc, { longestSwimMinLastLookback: null })), "swim").find((x) => x.details.long)!;
    expect(none.durationMin).toBe(SWIM.longSwimFloorMin);
  });

  it("never plans a long swim over the cap, and skips the cap without a lookback", () => {
    const SWIM = RULES["volume.swim"].params;
    const peak = byName("peak");
    const sc = { ...peak, targets: { ...peak.targets, swimMin: 270, enduranceMin: peak.targets.enduranceMin + 105 } };
    const free = ofKind(buildWeek(input(sc)), "swim").find((x) => x.details.long)!;
    expect(free.durationMin).toBeGreaterThan(SWIM.longSwimCapMin);
    const capped = ofKind(buildWeek(input(sc, { longestSwimMinLastLookback: 200 })), "swim");
    expect(Math.max(...capped.map((x) => x.durationMin))).toBe(SWIM.longSwimCapMin);
  });

  it("caps the long run at the lookback longest × (1 + longRunMaxIncreasePct) (Ruling 6)", () => {
    const sc = byName("build");
    const longest = 40;
    const cap = Math.floor(longest * (1 + RUN.longRunMaxIncreasePct / 100));
    const uncapped = buildWeek(input(sc));
    expect(ofKind(uncapped, "run").find((x) => x.details.long)!.durationMin).toBeGreaterThan(cap);

    const w = buildWeek(input(sc, { longestRunMinLastLookback: longest }));
    const runs = ofKind(w, "run");
    const long = runs.find((x) => x.details.long)!;
    expect(long.durationMin).toBe(cap);
    expect(long.ruleIds).toContain("volume.run");
    expect(long.details.longRunCap).toMatchObject({ capMin: cap, lookbackLongestMin: longest });
    for (const r of runs) expect(r.durationMin).toBeLessThanOrEqual(cap);
    expect(sum(runs)).toBeLessThanOrEqual(sc.targets.runMin);

    // A tight cap drops what the other runs cannot absorb, and says so.
    const tight = buildWeek(input(sc, { longestRunMinLastLookback: 30 }));
    const tRuns = ofKind(tight, "run");
    const tLong = tRuns.find((x) => x.details.long)!;
    const tCap = Math.floor(30 * (1 + RUN.longRunMaxIncreasePct / 100));
    expect(tLong.durationMin).toBe(tCap);
    for (const r of tRuns) expect(r.durationMin).toBeLessThanOrEqual(tCap);
    expect((tLong.details.longRunCap as { droppedMin: number }).droppedMin).toBeGreaterThan(0);
    expect(sum(tRuns)).toBeLessThan(sc.targets.runMin);

    // No cap when the input is null.
    expect(ofKind(uncapped, "run").every((x) => !x.details.longRunCap)).toBe(true);
  });

  it("never lets one short run cap every continuous run below a first session's length", () => {
    const w = buildWeek(input(byName("base"), { longestRunMinLastLookback: 5.4 }));
    const long = ofKind(w, "run").find((x) => x.details.long)!;
    expect(long.durationMin).toBe(RUN.longRunCapFloorMin);
    expect(long.details.longRunCap).toMatchObject({ capMin: RUN.longRunCapFloorMin });
  });

  it("leaves walk-run sessions to the walk-run progression, not the single-run cap", () => {
    const sc = byName("walk-run base");
    const capped = ofKind(buildWeek(input(sc, { longestRunMinLastLookback: 5.4 })), "run");
    expect(capped.every((x) => !x.details.longRunCap)).toBe(true);
    expect(capped.map((x) => x.durationMin)).toEqual(ofKind(buildWeek(input(sc)), "run").map((x) => x.durationMin));
  });

  it("makes the long session clearly longer when a sport has only two", () => {
    // Swim 93 min in two sessions: about 60/40, so 55 and 35 rather than 47 and 46.
    const swims = ofKind(buildWeek(input(byName("walk-run base"))), "swim");
    expect(swims).toHaveLength(2);
    const long = swims.find((x) => x.details.long)!;
    const easy = swims.find((x) => !x.details.long)!;
    expect([long.durationMin, easy.durationMin]).toEqual([55, 35]);
  });

  it("grows the long ride and long run through build, toward longSharePeak at peak", () => {
    const sc = byName("peak");
    const longOf = (w: PlannedSessionDraft[], k: string) => ofKind(w, k).find((x) => x.details.long)!.durationMin;
    const flat = buildWeek(input(sc));
    const full = buildWeek(input(sc, { buildProgress: 1 }));
    expect(longOf(full, "bike")).toBeGreaterThan(longOf(flat, "bike"));
    expect(longOf(full, "run")).toBeGreaterThan(longOf(flat, "run"));
    // About longSharePeak of the sport's minutes (swims and rides round to 5 min).
    expect(Math.abs(longOf(full, "bike") - sc.targets.bikeMin * WT.longSharePeak.bike)).toBeLessThan(WT.roundToMin);
    expect(Math.abs(longOf(full, "run") - sc.targets.runMin * WT.longSharePeak.run)).toBeLessThanOrEqual(1);
    const half = buildWeek(input(sc, { buildProgress: 0.5 }));
    expect(longOf(half, "bike")).toBeGreaterThan(longOf(flat, "bike"));
    expect(longOf(half, "bike")).toBeLessThan(longOf(full, "bike"));
  });

  it("puts the long swim on the least busy day, not with the long run or long ride", () => {
    for (const sc of SCENARIOS) {
      const w = buildWeek(input(sc));
      const longSwim = dow(ofKind(w, "swim").find((x) => x.details.long)!.localDate);
      expect(longSwim, sc.name).not.toBe(SETTINGS.longRunDow);
      expect(longSwim, sc.name).not.toBe(SETTINGS.longRideDow);
    }
    // Live-like layout (long ride Sat, long run Sun, rest Mon): Friday is otherwise empty.
    const w = buildWeek(input(byName("walk-run base")));
    expect(dow(ofKind(w, "swim").find((x) => x.details.long)!.localDate)).toBe(4);
  });

  it("race week: race day is the race, the day before a short shakeout, legs fresh", () => {
    const RW = RULES["season.raceWeek"].params;
    // Race on Sunday 2026-11-22 of the test week.
    const w = buildWeek(input({ ...byName("taper"), phase: "race" }, {}, { raceDate: "2026-11-22" }));
    const on = (d: number) => w.filter((x) => dow(x.localDate) === d);
    expect(on(6).map((x) => [x.kind, x.title])).toEqual([["rest", "Race Day"]]);
    const before = on(5);
    expect(before).toHaveLength(1);
    expect(ENDURANCE.has(before[0].kind)).toBe(true);
    expect(before[0].durationMin).toBeLessThanOrEqual(RW.shakeoutMin);
    expect(HARD.has(before[0].intensity)).toBe(false);
    expect(before[0].details.long).toBeFalsy();
    // No lower-body lifting all week; no lifting, lower-leg or core in the last days.
    expect(strength(w).some((x) => templateOf(x) === "lower")).toBe(false);
    expect(w.some((x) => x.details.plyo)).toBe(false);
    for (const x of w.filter((y) => ["strength", "lower_leg", "core"].includes(y.kind))) {
      expect(6 - dow(x.localDate), x.title).toBeGreaterThan(RW.noLiftDaysBefore);
    }
  });

  it("race week: nothing is planned after a mid-week race", () => {
    const w = buildWeek(input({ ...byName("taper"), phase: "race" }, {}, { raceDate: "2026-11-19" }));
    expect(w.filter((x) => dow(x.localDate) === 3).map((x) => x.title)).toEqual(["Race Day"]);
    for (const x of w.filter((y) => dow(y.localDate) > 3)) expect(x.kind, x.localDate).toBe("rest");
  });

  it("puts the easy swim on the lightest day", () => {
    // Walk-run base: Tuesday has a ride, Wednesday only a short walk-run.
    const w = buildWeek(input(byName("walk-run base")));
    const easySwim = ofKind(w, "swim").find((x) => !x.details.long)!;
    const minutesOn = (d: number) => w.filter((x) => ENDURANCE.has(x.kind) && x.kind !== "swim" && dow(x.localDate) === d).reduce((t, x) => t + x.durationMin, 0);
    const d = dow(easySwim.localDate);
    for (const other of [1, 2, 3, 4, 5, 6]) {
      if (other === d || other === dow(ofKind(w, "swim").find((x) => x.details.long)!.localDate)) continue;
      expect(minutesOn(d), `day ${d} vs ${other}`).toBeLessThanOrEqual(minutesOn(other));
    }
  });

  it("rounds swims and rides to 5 minutes, and keeps runs to the minute", () => {
    for (const sc of SCENARIOS) {
      for (const x of buildWeek(input(sc)).filter((y) => y.kind === "swim" || y.kind === "bike")) {
        expect(x.durationMin % WT.roundToMin, `${sc.name} ${x.title}`).toBe(0);
      }
    }
    // A 10% weekly step on 45 min is under 5 min, so rounding runs down would freeze them.
    const sc = byName("walk-run base");
    const runs = ofKind(buildWeek(input({ ...sc, targets: { ...sc.targets, runMin: 47 } })), "run");
    expect(sum(runs)).toBe(47);
  });

  it("same-day cardio goes in window 0 and strength in window 1 when two windows exist", () => {
    const w = buildWeek(input(byName("build")));
    const shared = strength(w).filter((s) => w.some((x) => x.localDate === s.localDate && ENDURANCE.has(x.kind)));
    expect(shared.length).toBeGreaterThan(0);
    for (const s of shared) {
      const day = w.filter((x) => x.localDate === s.localDate);
      expect(day[0].slot).toBe(0);
      expect(ENDURANCE.has(day[0].kind)).toBe(true);
      expect(day[0].details.window).toBe(0);
      expect(s.details.window).toBe(1);
      expect(s.slot).toBeGreaterThan(0);
      expect(s.details.note).toBeUndefined();
    }
  });

  it("with one window, strength shares window 0 with a spacing note", () => {
    const w = buildWeek(input(byName("build"), {}, { windows: [{ start: "06:00", end: "09:00" }] }));
    const hours = RULES["concurrent.spacing"].params.minHoursBetweenHardCardioAndLift;
    const shared = strength(w).filter((s) => w.some((x) => x.localDate === s.localDate && ENDURANCE.has(x.kind)));
    expect(shared.length).toBeGreaterThan(0);
    for (const s of shared) {
      expect(s.details.window).toBe(0);
      expect(String(s.details.note)).toContain(`${hours} h`);
      expect(s.ruleIds).toContain("concurrent.spacing");
    }
  });

  it("restricted joint status drops running without moving its minutes elsewhere", () => {
    const sc = byName("build");
    const w = buildWeek(input(sc, {}, { jointStatus: "restricted" }));
    expect(ofKind(w, "run")).toHaveLength(0);
    expect(sum(ofKind(w, "bike"))).toBeLessThanOrEqual(sc.targets.bikeMin);
    expect(sum(ofKind(w, "swim"))).toBeLessThanOrEqual(sc.targets.swimMin);
    const noted = w.filter((x) => String(x.details.note ?? "").startsWith("Running paused (joint status: restricted)"));
    expect(noted).toHaveLength(1);
    expect(["bike", "swim"]).toContain(noted[0].kind);
    expect(noted[0].ruleIds).toContain("pain.jointStatus");
    // It is the week's first bike or swim session.
    const firstCardio = w.find((x) => x.kind === "bike" || x.kind === "swim")!;
    expect(noted[0]).toBe(firstCardio);
    // No quality at all under restricted: every endurance session is z2.
    for (const x of w.filter((y) => ENDURANCE.has(y.kind))) expect(x.intensity, x.title).toBe("z2");
  });

  it("quality sessions keep their full duration: hard block plus easy warm-up and cool-down", () => {
    for (const sc of SCENARIOS) {
      const w = buildWeek(input(sc));
      for (const x of w.filter((y) => HARD.has(y.intensity))) {
        const st = x.details.structure as { warmUpMin: number; hardMin: number; coolDownMin: number };
        expect(st.warmUpMin + st.hardMin + st.coolDownMin, `${sc.name} ${x.title}`).toBe(x.durationMin);
        expect(st.hardMin).toBe(x.details.hardMin);
        expect(st.warmUpMin).toBeGreaterThanOrEqual(WT.minWarmUpMin);
        expect(st.coolDownMin).toBeGreaterThanOrEqual(WT.minCoolDownMin);
        expect(st.hardMin).toBeLessThanOrEqual(x.durationMin * WT.maxHardShareOfSession);
        expect(String(x.details.note)).toBe(
          `${st.warmUpMin} min warm-up · ${st.hardMin} min ${x.intensity} · ${st.coolDownMin} min cool-down`,
        );
        expect(x.details.droppedMin).toBeUndefined();
      }
    }
  });

  it("taper keeps intensity: hardMin ≥ qualityMinMin per sport, and the week total ≈ target", () => {
    const sc = byName("taper");
    const w = buildWeek(input(sc));
    for (const k of ["swim", "bike", "run"]) {
      const hard = ofKind(w, k).filter((x) => HARD.has(x.intensity));
      expect(hard, k).toHaveLength(1);
      expect(Number(hard[0].details.hardMin), k).toBeGreaterThanOrEqual(WT.qualityMinMin);
    }
    const end = w.filter((x) => ENDURANCE.has(x.kind));
    // Rounding swims and rides to a step leaves each under one step short at most.
    expect(Math.abs(sum(end) - sc.targets.enduranceMin)).toBeLessThan(2 * WT.roundToMin);
  });

  it("puts the long swim in window 1 when two windows exist", () => {
    const w = buildWeek(input(byName("build")));
    const longSwim = ofKind(w, "swim").find((x) => x.details.long)!;
    expect(longSwim.details.window).toBe(1);
    const longRun = ofKind(w, "run").find((x) => x.details.long)!;
    expect(longRun.details.window).toBe(0);
    const one = buildWeek(input(byName("build"), {}, { windows: [{ start: "06:00", end: "09:00" }] }));
    expect(ofKind(one, "swim").find((x) => x.details.long)!.details.window).toBe(0);
  });

  it("walk-run reps never overrun a short session; the cycle shrinks when one cycle does not fit", () => {
    // Week 7: planned cycle is 4 run + 1 walk; 6 run minutes over 2 runs gives 3-minute sessions.
    const sc: Scenario = { name: "tiny", weekIndex: RUN.walkRunWeeks - 1, phase: "base", recovery: false, targets: { enduranceMin: 306, runMin: 6, swimMin: 100, bikeMin: 200 } };
    const runs = ofKind(buildWeek(input(sc)), "run");
    expect(runs.length).toBeGreaterThan(0);
    for (const r of runs) {
      const iv = r.details.intervals as { runMin: number; walkMin: number; reps: number };
      expect(Object.keys(iv).sort()).toEqual(["reps", "runMin", "walkMin"]);
      expect(iv.reps * (iv.runMin + iv.walkMin)).toBeLessThanOrEqual(r.durationMin);
      expect(iv.reps).toBeGreaterThanOrEqual(1);
      expect(iv.runMin + iv.walkMin).toBeLessThanOrEqual(r.durationMin);
    }
  });

  it("is deterministic and uses short human titles", () => {
    const a = buildWeek(input(byName("build")));
    const b = buildWeek(input(byName("build")));
    expect(a).toEqual(b);
    const titles = a.map((x) => x.title);
    expect(titles).toContain("Lower-leg block");
    expect(titles).toContain("Core");
    expect(titles).toContain("Rest");
    expect(titles.some((t) => /^Long ride \d+h( \d+m)?$/.test(t))).toBe(true);
    expect(titles.some((t) => /^Easy swim \d+ min$/.test(t))).toBe(true);
    // Every date is inside the week.
    for (const x of a) expect(x.localDate >= WEEK && x.localDate <= "2026-11-22").toBe(true);
  });

  it("rejects a weekStart that is not a Monday", () => {
    expect(() => buildWeek(input(byName("build"), { weekStart: "2026-11-17" }))).toThrow(RangeError);
  });

  it("holds every invariant for every valid day layout, phase and joint status", () => {
    const statuses: PlanSettings["jointStatus"][] = ["unrestricted", "caution", "restricted"];
    for (let rest = 0; rest < 7; rest++)
      for (let ride = 0; ride < 7; ride++)
        for (let run = 0; run < 7; run++) {
          if (new Set([rest, ride, run]).size !== 3) continue;
          for (const jointStatus of statuses)
            for (const sc of SCENARIOS) {
              const inp = input(sc, {}, { restDow: rest, longRideDow: ride, longRunDow: run, jointStatus });
              const w = buildWeek(inp);
              checkInvariants(w, inp);
              if (jointStatus === "restricted") {
                const caution = buildWeek({ ...inp, settings: { ...inp.settings, jointStatus: "caution" } });
                expect(ofKind(w, "run")).toHaveLength(0);
                expect(sum(ofKind(w, "bike"))).toBeLessThanOrEqual(sum(ofKind(caution, "bike")));
                expect(sum(ofKind(w, "swim"))).toBeLessThanOrEqual(sum(ofKind(caution, "swim")));
                // A tightening status never raises hard minutes on any sport.
                for (const k of ["swim", "bike", "run"]) {
                  expect(hardMinutes(ofKind(w, k))).toBeLessThanOrEqual(hardMinutes(ofKind(caution, k)));
                }
              }
            }
        }
  }, 120_000); // exhaustive sweep; slow when the full suite runs in parallel
});

describe("week.swimSets", () => {
  type Sets = { warmUpMin: number; drill: { name: string; min: number } | null; mainMin: number; coolDownMin: number };
  const parts = (s: Sets) => s.warmUpMin + (s.drill?.min ?? 0) + s.mainMin + s.coolDownMin;

  it("gives every easy and long swim sets that fill it, with drills only on easy swims", () => {
    const w = buildWeek(input(byName("base")));
    const swims = ofKind(w, "swim");
    expect(swims.length).toBeGreaterThan(1);
    for (const s of swims) {
      const sets = s.details.swimSets as Sets;
      expect(sets, s.title).toBeDefined();
      expect(parts(sets)).toBe(s.durationMin);
      expect(Boolean(sets.drill)).toBe(!s.details.long);
      expect(s.ruleIds).toContain("week.swimSets");
    }
  });

  it("rotates drills across the week's easy swims", () => {
    const easy = ofKind(buildWeek(input(byName("base"), {}, { secondRestDow: null })), "swim").filter((s) => !s.details.long);
    const names = easy.map((s) => (s.details.swimSets as Sets).drill?.name);
    if (names.length > 1) expect(new Set(names).size).toBe(names.length);
  });

  it("leaves quality swims to their own structure", () => {
    const w = buildWeek(input(byName("taper")));
    for (const s of ofKind(w, "swim").filter((x) => HARD.has(x.intensity))) expect(s.details.swimSets).toBeUndefined();
  });
});

describe("recovery week (season.recoveryWeek)", () => {
  // Invented: this week's 165 ride minutes, and the recovery week's 70% of them.
  const F = RULES["season.recoveryWeek"].params.volumeFactor;
  const normal = { enduranceMin: 266, runMin: 41, swimMin: 60, bikeMin: 165 };
  const cut = { enduranceMin: 218, runMin: Math.round(41 * F), swimMin: 60, bikeMin: Math.round(165 * F) };
  const week = (recovery: boolean, targets: WeeklyTargets) =>
    buildWeek(input({ name: "x", weekIndex: 2, phase: "base", recovery, targets }));
  const rides = (w: PlannedSessionDraft[]) => ofKind(w, "bike");
  const longRide = (w: PlannedSessionDraft[]) => rides(w).find((r) => r.details.long)!.durationMin;

  it("keeps the full week's number of rides, each shorter", () => {
    const full = week(false, normal);
    const rec = week(true, cut);
    expect(rides(rec)).toHaveLength(rides(full).length);
    expect(sum(rides(rec))).toBe(cut.bikeMin - (cut.bikeMin % WT.roundToMin));
  });

  it("never makes the long ride longer than the full week's", () => {
    expect(longRide(week(true, cut))).toBeLessThan(longRide(week(false, normal)));
  });
});

describe("focusLongRunMi", () => {
  it("steps 1 mi per week from the longest recent run, rounded, up to the 12 mi peak", () => {
    expect(focusLongRunMi(3.1, 0, 8)).toBe(4);
    expect(focusLongRunMi(3.1, 6, 2)).toBe(10);
    expect(focusLongRunMi(4.4, 0, 6)).toBe(5); // a 5 mi run cut short repeats 5
    expect(focusLongRunMi(14, 0, 3)).toBe(12);
  });
  it("lets the last long run before race week take the 2 mi step", () => {
    expect(focusLongRunMi(3.1, 7, 1)).toBe(12);
    expect(focusLongRunMi(11, 0, 1)).toBe(12);
  });
});

describe("run focus (season.runFocus)", () => {
  const RF = RULES["season.runFocus"].params;
  // Invented: a Sunday half marathon on 2027-02-14 (race week starts 2027-02-08), long run Monday.
  const HM: Partial<PlanSettings> = { runRaceDate: "2027-02-14", runRaceGoalSecPerMi: 570, startRunSecPerMi: 660, longRunDow: 0, restDow: 6, longRideDow: 5 };
  const monday = (weeksBefore: number) => new Date(Date.UTC(2027, 1, 8 - 7 * weeksBefore)).toISOString().slice(0, 10);
  const focusOf = (weeksBefore: number, quality: "tempo" | "racePace" | "timeTrial" | null = null) => ({
    weeksBefore,
    quality,
    raceDow: weeksBefore === 0 ? 6 : null,
    postRace: weeksBefore === -1,
    daysSinceRace: weeksBefore === -1 ? 1 : null,
    lighterLower: false,
  });
  const targets = { enduranceMin: 330, runMin: 130, swimMin: 60, bikeMin: 140 };
  const week = (weeksBefore: number, quality: "tempo" | "racePace" | "timeTrial" | null, over: Partial<BuildWeekInput> = {}) =>
    buildWeek(
      input(
        { name: "focus", weekIndex: 10, phase: "base", recovery: false, targets },
        { weekStart: monday(weeksBefore), runFocus: focusOf(weeksBefore, quality), longestRunMinLastLookback: 50, ...over },
        HM,
      ),
    );
  const longRun = (w: PlannedSessionDraft[]) => ofKind(w, "run").find((r) => r.details.long);

  it("plans 3 runs and at most 2 swims and 2 rides, the easy ride shorter than the long one", () => {
    const w = week(8, null);
    expect(ofKind(w, "run")).toHaveLength(RF.runsPerWeek);
    expect(ofKind(w, "swim").length).toBeLessThanOrEqual(RF.maintenanceSessions);
    const rides = ofKind(w, "bike");
    expect(rides.length).toBeLessThanOrEqual(RF.maintenanceSessions);
    const long = rides.find((r) => r.details.long)!.durationMin;
    for (const r of rides.filter((x) => !x.details.long)) expect(r.durationMin).toBeLessThanOrEqual(Math.floor(long * RF.maintenanceEasyOfLong.bike));
  });

  it("caps each maintenance ride and swim, dropping the rest", () => {
    const w = week(8, null, { targets: { ...targets, bikeMin: 200, swimMin: 120 } });
    for (const r of ofKind(w, "bike")) expect(r.durationMin).toBeLessThanOrEqual(RF.maintenanceMaxMin.bike);
    for (const r of ofKind(w, "swim")) expect(r.durationMin).toBeLessThanOrEqual(RF.maintenanceMaxMin.swim);
  });

  it("grows the long run to 15% over the longest recent run, even in a recovery week", () => {
    const cap = Math.floor(50 * (1 + RF.longRunGrowthPct / 100));
    expect(longRun(week(8, null))!.durationMin).toBe(cap);
    const rec = week(8, null, { recovery: true, targets: { ...targets, runMin: 110 } });
    expect(longRun(rec)!.durationMin).toBe(cap);
  });

  it("keeps easy runs within 75% of the long run", () => {
    const w = week(8, null, { targets: { ...targets, runMin: 200 } });
    const long = longRun(w)!.durationMin;
    for (const r of ofKind(w, "run").filter((x) => !x.details.long)) expect(r.durationMin).toBeLessThanOrEqual(Math.floor(long * RF.easyRunMaxOfLong));
  });

  it("adds a tempo run, then race-pace work at the goal pace", () => {
    expect(ofKind(week(7, "tempo"), "run").some((r) => r.intensity === "tempo")).toBe(true);
    const rp = ofKind(week(3, "racePace"), "run").find((r) => r.details.racePace);
    expect(rp?.details.racePace).toEqual({ secPerMi: 570 });
    expect(String(rp?.details.note)).toContain("9:30/mi");
  });

  it("drops the quality run in a recovery week", () => {
    const w = week(7, "tempo", { recovery: true, targets: { ...targets, runMin: 110 } });
    expect(ofKind(w, "run").some((r) => HARD.has(r.intensity))).toBe(false);
  });

  it("plans a 5K time trial no longer than the week's long run", () => {
    const w = week(5, "timeTrial");
    const trial = ofKind(w, "run").find((r) => r.details.timeTrial)!;
    expect(trial.title).toMatch(/5K time trial/);
    expect(trial.durationMin).toBeLessThanOrEqual(longRun(w)!.durationMin);
  });

  it("sets the long run in miles: 1 mi past the longest recent run, timed at the starting pace", () => {
    const w = week(8, null, { longestRunMiRecent: 3.1, longRunWeeksAhead: 0 });
    const lr = longRun(w)!;
    expect(lr.title).toBe("Long run 4 mi");
    expect(lr.details.longRunMi).toEqual({ miles: 4, paceSecPerMi: 660 });
    expect(lr.durationMin).toBe(44);
    // The single-run cap (50 min longest × 1.15) does not trim it; easy runs stay within 75% of it.
    const later = longRun(week(4, null, { longestRunMiRecent: 3.1, longRunWeeksAhead: 4 }))!;
    expect(later.details.longRunMi).toMatchObject({ miles: 8 });
    expect(later.durationMin).toBe(88);
  });

  it("gives the other runs at least minRunMin each when the long run takes most of the week", () => {
    const w = week(2, null, { longestRunMiRecent: 9, longRunWeeksAhead: 0, targets: { ...targets, runMin: 100 } });
    for (const r of ofKind(w, "run").filter((x) => !x.details.long)) expect(r.durationMin).toBeGreaterThanOrEqual(RF.minRunMin);
  });

  it("keeps building the mile long run in a recovery week", () => {
    const w = week(6, null, { recovery: true, longestRunMiRecent: 6, longRunWeeksAhead: 0, targets: { ...targets, runMin: 110 } });
    expect(longRun(w)!.details.longRunMi).toMatchObject({ miles: 7 });
  });

  it("falls back to minutes with no recent run", () => {
    expect(longRun(week(8, null, { longestRunMiRecent: null }))!.details.longRunMi).toBeUndefined();
  });

  it("the week after the race: rest the day after, no running for 3 days, no long run", () => {
    const w = week(-1, null, { recovery: true });
    const mon = monday(-1);
    expect(w.filter((s) => s.localDate === mon).map((s) => s.kind)).toEqual(["rest"]);
    const runs = ofKind(w, "run");
    expect(runs.length).toBeGreaterThan(0);
    for (const r of runs) expect(r.localDate > addDaysIso(mon, RF.postRaceNoRunDays - 1)).toBe(true);
    expect(runs.some((r) => r.details.long)).toBe(false);
  });

  it("race week: the half marathon on its date, no long run and no Lower day", () => {
    const w = week(0, null);
    const race = w.find((s) => s.details.race);
    expect(race?.kind).toBe("run");
    expect(race?.localDate).toBe("2027-02-14");
    expect(race?.durationMin).toBe(Math.round((RF.raceMi * 570) / 60));
    expect(ofKind(w, "run").filter((r) => !r.details.race).some((r) => r.details.long)).toBe(false);
    expect(strength(w).some((x) => templateOf(x) === "lower")).toBe(false);
  });
});
