import { describe, expect, it } from "vitest";
import { RULES } from "@/lib/engine/rules/catalog";
import { titleCase } from "@/lib/ui/title-case";
import {
  weekStrip,
  filterRules,
  poolDisplay,
  AREA_LABEL,
  EVIDENCE_LABEL,
  INTENSITY_LABEL,
  KIND_LABEL,
  PHASE_LABEL,
  dayHeading,
  detailNotes,
  effortLine,
  humanizeParams,
  intervalsLine,
  parseWeekParam,
  phaseBlocks,
  prescriptionLine,
  sessionMetaLabel,
  formatClock,
  parseClock,
  settingsFromForm,
  swimSetLines,
  structureLine,
  weeksToRace,
  weekCard,
} from "./view";
import type { PlanSettings } from "./settings";

const CURRENT: PlanSettings = {
  raceDate: "2027-10-17",
  seasonStart: "2026-10-26",
  windows: [{ start: "06:00", end: "09:00" }],
  longRideDow: 5,
  longRunDow: 6,
  restDow: 0,
  secondRestDow: null,
  jointStatus: "caution",
  poolLengthM: 22.86,
  wakeTime: null,
  painSide: null,
  poolUnit: "yd", startSwimSecPer100Yd: null, startRunSecPerMi: null, startBikeMph: null, goalSec: null, painMonitoring: true, liftsSince: null, runRaceDate: null, runRaceGoalSecPerMi: null, raceWetsuit: false,
  planKind: "triathlon",
};

function form(entries: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

const VALID = {
  raceDate: "2027-09-12",
  w1Start: "06:00",
  w1End: "09:00",
  w2Start: "",
  w2End: "",
  longRideDow: "5",
  longRunDow: "6",
  restDow: "0",
  jointStatus: "unrestricted",
  poolLength: "25",
  poolUnit: "yd",
};

describe("parseWeekParam", () => {
  it("keeps a valid Monday", () => {
    expect(parseWeekParam("2026-10-26", "2026-10-21")).toBe("2026-10-26");
  });
  it("falls back to the current local week when missing, malformed or not a Monday", () => {
    expect(parseWeekParam(undefined, "2026-10-21")).toBe("2026-10-19");
    expect(parseWeekParam("2026-10-27", "2026-10-21")).toBe("2026-10-19");
    expect(parseWeekParam("2026-13-02", "2026-10-21")).toBe("2026-10-19");
    expect(parseWeekParam("nope", "2026-10-21")).toBe("2026-10-19");
    expect(parseWeekParam(["2026-10-26", "x"], "2026-10-21")).toBe("2026-10-26");
  });
});

describe("dayHeading", () => {
  it("shows weekday and date", () => {
    expect(dayHeading("2026-10-26")).toBe("Mon Oct 26");
  });
});

describe("session detail lines", () => {
  it("formats a prescription line with or without a weight", () => {
    expect(prescriptionLine({ exercise: "Leg Press", sets: 3, repRange: [10, 12], targetWeightLb: 185, note: "" })).toBe(
      "Leg Press 3 × 10–12 @ 185 lb",
    );
    expect(prescriptionLine({ exercise: "Dead Bug", sets: 2, repRange: [8, 8], targetWeightLb: null, note: "x" })).toBe(
      "Dead Bug 2 × 8 @ —",
    );
  });
  it("formats walk-run intervals", () => {
    expect(intervalsLine({ runMin: 2, walkMin: 1, reps: 10 })).toBe("10 × (run 2 min, walk 1 min)");
  });
  it("says what easy means on an easy swim, ride or run", () => {
    expect(effortLine("swim", "z2")).toBe("Easy: Zone 2, 60–70% of max heart rate. You can talk in full sentences.");
    expect(effortLine("run", "z1")).toBe("Easy: Zone 1, 50–60% of max heart rate. You can talk in full sentences.");
    expect(effortLine("bike", "tempo")).toBeNull();
    expect(effortLine("core", "easy")).toBeNull();
  });

  it("formats a quality structure", () => {
    expect(structureLine({ warmUpMin: 15, hardMin: 20, coolDownMin: 10 }, "tempo")).toBe(
      "15 min warm-up · 20 min tempo · 10 min cool-down",
    );
  });
  it("collects notes from details", () => {
    const notes = detailNotes({
      note: "Running paused (joint status: restricted)",
      longRunCap: { capMin: 50, lookbackLongestMin: 45.4302, lookbackDays: 30, trimmedMin: 10, movedMin: 6, droppedMin: 4 },
      longBound: { boundMin: 90, droppedMin: 15 },
      plyo: true,
      extraWalkMin: 3,
    });
    expect(notes).toContain("Running paused (joint status: restricted)");
    expect(notes.some((n) => n.includes("capped at 50 min") && n.includes("45 min"))).toBe(true);
    expect(notes.some((n) => n.includes("90 min"))).toBe(true);
    expect(notes.some((n) => /plyometric/i.test(n))).toBe(true);
    expect(notes.some((n) => n.includes("3 min"))).toBe(true);
  });
  it("explains a mile-based long run's time", () => {
    expect(detailNotes({ longRunMi: { miles: 4, paceSecPerMi: 660 } })).toEqual([
      "4 mi easy, about 44 min at 11:00/mi. Go by distance, not the clock",
    ]);
  });
  it("returns nothing for empty details", () => {
    expect(detailNotes({})).toEqual([]);
  });

  it("spells out a swim's sets, then a nonstop main set", () => {
    const rep = { downBacks: 2, distance: 95, unit: "yd" as const, restSeconds: 30, repMin: 2.3 };
    const drill = { name: "catch-up", cue: "Leave one hand out front until the other hand touches it.", min: 5 };
    expect(detailNotes({ swimSets: { warmUpMin: 5, drill, rep, mainMin: 17, nonstop: false, coolDownMin: 3 } })).toEqual([
      "Warm-up: 5 min easy, rest when you need to",
      "Drill: 5 min catch-up, one down-and-back at a time. Leave one hand out front until the other hand touches it.",
      "Main set: 2 down-and-backs (about 95 yd), rest 30 s. Repeat for 17 min",
      "Cool-down: 3 min easy",
    ]);
    const nonstop = detailNotes({ swimSets: { warmUpMin: 5, drill: null, rep: { ...rep, downBacks: 1 }, mainMin: 32, nonstop: true, coolDownMin: 3 } });
    expect(nonstop).toContain("Main set: 32 min nonstop");
    expect(nonstop.some((n) => n.startsWith("Drill"))).toBe(false);
  });
});

describe("humanizeParams", () => {
  it("turns params into readable label/value pairs, never JSON", () => {
    const out = humanizeParams({
      taperWeeks: 2,
      maxWeeklyIncreasePct: 10,
      setsPerMusclePerWeek: [10, 14],
      whenAllSetsAtMax: true,
      swapTo: "z1_or_mobility",
      walkRun: { startRunMin: 1, everyWeeks: 2 },
    });
    expect(out).toEqual([
      { label: "Taper", value: "2 weeks" },
      { label: "Max weekly increase", value: "10%" },
      { label: "Sets per muscle per week", value: "10–14" },
      { label: "When all sets at max", value: "yes" },
      { label: "Swap to", value: "z1 or mobility" },
      {
        label: "Walk run",
        children: [
          { label: "Start run", value: "1 min" },
          { label: "Every", value: "2 weeks" },
        ],
      },
    ]);
  });
  it("adds units for hours, days, seconds and bpm", () => {
    expect(humanizeParams({ startHours: 5, rollingDays: 7, holdSeconds: [20, 40], elevatedBpm: 5, volumeFactor: 0.7, days: 1, startMinPerWeek: 45 })).toEqual([
      { label: "Start", value: "5 h" },
      { label: "Rolling", value: "7 days" },
      { label: "Hold", value: "20–40 s" },
      { label: "Elevated", value: "5 bpm" },
      { label: "Volume factor", value: "70%" },
      { label: "Days", value: "1" },
      { label: "Start", value: "45 min/week" },
    ]);
  });
});

describe("humanizeParams with lists of objects", () => {
  it("numbers each object in a list instead of printing [object Object]", () => {
    const out = humanizeParams({ tiers: [{ maxMin: 30 }, { maxMin: 75 }] });
    expect(JSON.stringify(out)).not.toContain("[object Object]");
    expect(out).toEqual([
      {
        label: "Tiers",
        children: [
          { label: "1", children: humanizeParams({ maxMin: 30 }) },
          { label: "2", children: humanizeParams({ maxMin: 75 }) },
        ],
      },
    ]);
  });
});

describe("humanizeParams open-ended tiers", () => {
  it("shows a last tier's sentinel maxMin as 'over' the previous tier's max", () => {
    const out = humanizeParams({ tiers: [{ maxMin: 90, gPerKg: [6, 8] }, { maxMin: 240 }, { maxMin: 9999, gPerKg: [8, 12] }] });
    const tiers = (out[0] as { children: { children: { label: string; value?: string }[] }[] }).children;
    expect(tiers[1].children[0]).toEqual({ label: "Planned endurance up to", value: "240 min" });
    expect(tiers[2].children[0]).toEqual({ label: "Planned endurance", value: "over 240 min" });
    expect(tiers[2].children[1]).toEqual({ label: "Per kg of bodyweight", value: "8–12 g" });
    expect(JSON.stringify(out)).not.toContain("9999");
  });

  it("renders the catalog's carb tiers without 9999", () => {
    const tiers = RULES["nutrition.carbsByLoad"].params.tiers;
    const prev = tiers[tiers.length - 2].maxMin;
    const text = JSON.stringify(humanizeParams(RULES["nutrition.carbsByLoad"].params));
    expect(text).not.toContain("9999");
    expect(text).toContain(`over ${prev} min`);
  });

  it("leaves an ordinary last tier (or a lone tier) alone", () => {
    expect(JSON.stringify(humanizeParams({ tiers: [{ maxMin: 30 }, { maxMin: 75 }] }))).toContain("75 min");
    expect(JSON.stringify(humanizeParams({ tiers: [{ maxMin: 9999 }] }))).toContain("9999 min");
  });
});

describe("humanizeParams labels", () => {
  it("uses friendlier labels for terse keys and passes a parent's unit to its children", () => {
    expect(
      humanizeParams({
        defaultIncrementLb: 5,
        rirCompound: [2, 3],
        swcSd: 0.5,
        minHoursBetweenHardCardioAndLift: 6,
        typicalSessionMin: { swim: 40 },
      }),
    ).toEqual([
      { label: "Default increment", value: "5 lb" },
      { label: "Reps in reserve (big lifts)", value: "2–3" },
      { label: "Smallest worthwhile change", value: "0.5 SD" },
      { label: "Min hours between hard cardio and lift", value: "6 h" },
      { label: "Typical session", children: [{ label: "Swim", value: "40 min" }] },
    ]);
  });
});

describe("season helpers", () => {
  const weeks = [
    { weekStart: "2026-10-26", index: 0, phase: "base" as const, recovery: false, gainPhase: true },
    { weekStart: "2026-11-02", index: 1, phase: "base" as const, recovery: true, gainPhase: true },
    { weekStart: "2026-11-09", index: 2, phase: "build" as const, recovery: false, gainPhase: false },
  ];
  it("groups consecutive weeks into phase blocks", () => {
    const b = phaseBlocks(weeks);
    expect(b.map((x) => [x.phase, x.weeks.length, x.start, x.end])).toEqual([
      ["base", 2, "2026-10-26", "2026-11-08"],
      ["build", 1, "2026-11-09", "2026-11-15"],
    ]);
  });
  it("counts weeks from this week to the race week", () => {
    expect(weeksToRace("2026-10-19", "2027-10-17")).toBe(51);
    expect(weeksToRace("2027-10-11", "2027-10-17")).toBe(0);
    expect(weeksToRace("2027-10-18", "2027-10-17")).toBe(0);
  });
});

describe("parseClock", () => {
  it("reads paces as m:ss and goals as h:mm", () => {
    expect(parseClock("2:05", "pace")).toBe(125);
    expect(parseClock("11:00", "pace")).toBe(660);
    expect(parseClock("6:00", "goal")).toBe(21600);
    expect(parseClock("5:45", "goal")).toBe(20700);
    for (const junk of ["", "abc", "1:7", "1:60", "-1:00"]) expect(parseClock(junk, "pace"), junk).toBeNull();
  });
});

describe("formatClock", () => {
  it("writes back what parseClock reads", () => {
    expect(formatClock(125, "pace")).toBe("2:05");
    expect(formatClock(660, "pace")).toBe("11:00");
    expect(formatClock(21600, "goal")).toBe("6:00");
    expect(formatClock(null, "goal")).toBe("");
  });
});

describe("settingsFromForm race wetsuit", () => {
  it("is on only when the box is checked", () => {
    const on = settingsFromForm(form({ ...VALID, raceWetsuit: "on" }), CURRENT);
    expect(on.ok && on.settings.raceWetsuit).toBe(true);
    const off = settingsFromForm(form({ ...VALID }), CURRENT);
    expect(off.ok && off.settings.raceWetsuit).toBe(false);
  });
});

describe("settingsFromForm pain monitoring", () => {
  it("is on when the box is checked and off when it isn't", () => {
    const on = settingsFromForm(form({ ...VALID, painMonitoring: "on" }), CURRENT);
    expect(on.ok && on.settings.painMonitoring).toBe(true);
    const off = settingsFromForm(form({ ...VALID }), CURRENT);
    expect(off.ok && off.settings.painMonitoring).toBe(false);
  });
});

describe("settingsFromForm second rest day", () => {
  it("stores the chosen day, and None clears it", () => {
    const set = settingsFromForm(form({ ...VALID, secondRestDow: "3" }), CURRENT);
    expect(set.ok && set.settings.secondRestDow).toBe(3);
    const none = settingsFromForm(form({ ...VALID, secondRestDow: "" }), CURRENT);
    expect(none.ok && none.settings.secondRestDow).toBe(null);
  });
});

describe("settingsFromForm starting paces and goal", () => {
  it("stores them, and a blank clears to none", () => {
    const set = settingsFromForm(form({ ...VALID, startSwim: "2:05", startRun: "11:00", startBike: "15.5", goal: "5:45" }), CURRENT);
    expect(set.ok && [set.settings.startSwimSecPer100Yd, set.settings.startRunSecPerMi, set.settings.startBikeMph, set.settings.goalSec]).toEqual([
      125, 660, 15.5, 20700,
    ]);
    const blank = settingsFromForm(form({ ...VALID, startSwim: "", startRun: "", startBike: "", goal: "" }), CURRENT);
    expect(blank.ok && [blank.settings.startSwimSecPer100Yd, blank.settings.startRunSecPerMi, blank.settings.startBikeMph, blank.settings.goalSec]).toEqual([
      null, null, null, null,
    ]);
  });
  it("names the field when a pace can't be read", () => {
    const bad = settingsFromForm(form({ ...VALID, startSwim: "fast" }), CURRENT);
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.error).toMatch(/swim pace/i);
  });
});

describe("settingsFromForm wake time", () => {
  it("reads an HH:MM wake time, and an empty field as none", () => {
    const set = settingsFromForm(form({ ...VALID, wakeTime: "07:00" }), CURRENT);
    expect(set.ok && set.settings.wakeTime).toBe("07:00");
    const blank = settingsFromForm(form({ ...VALID, wakeTime: "" }), CURRENT);
    expect(blank.ok && blank.settings.wakeTime).toBeNull();
  });
});

describe("settingsFromForm", () => {
  it("parses a valid form, dropping an empty second window and converting yards", () => {
    const r = settingsFromForm(form(VALID), CURRENT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.settings.raceDate).toBe("2027-09-12");
    expect(r.settings.seasonStart).toBe(CURRENT.seasonStart);
    expect(r.settings.windows).toEqual([{ start: "06:00", end: "09:00" }]);
    expect(r.settings.jointStatus).toBe("unrestricted");
    expect(r.settings.poolLengthM).toBeCloseTo(22.86, 2);
  });
  it("keeps two windows and meters", () => {
    const r = settingsFromForm(form({ ...VALID, w2Start: "11:30", w2End: "13:30", poolLength: "50", poolUnit: "m" }), CURRENT);
    expect(r.ok && r.settings.windows.length).toBe(2);
    expect(r.ok && r.settings.poolLengthM).toBe(50);
  });
  it("gives a readable error for invalid input", () => {
    const sameDay = settingsFromForm(form({ ...VALID, restDow: "5" }), CURRENT);
    expect(sameDay).toEqual({ ok: false, error: "Long ride, long run and rest day must be three different days" });
    const early = settingsFromForm(form({ ...VALID, raceDate: "2026-11-15" }), CURRENT);
    expect(early.ok).toBe(false);
    expect(!early.ok && early.error).toMatch(/Race date/);
    const half = settingsFromForm(form({ ...VALID, w2Start: "11:30" }), CURRENT);
    expect(!half.ok && half.error).toMatch(/start and an end/);
    const pool = settingsFromForm(form({ ...VALID, poolLength: "abc" }), CURRENT);
    expect(!pool.ok && pool.error).toMatch(/Pool length/);
    const joint = settingsFromForm(form({ ...VALID, jointStatus: "bogus" }), CURRENT);
    expect(joint.ok).toBe(false);
    expect(!joint.ok && joint.error).not.toMatch(/\{|\[/);
  });
});

describe("weekStrip", () => {
  const s = (status: "planned" | "done" | "skipped", kind = "run") => ({ status, kind });
  it("gives each day of an invented week its state", () => {
    const days = [
      { date: "2026-03-02", sessions: [s("done"), s("done", "strength")] },
      { date: "2026-03-03", sessions: [s("planned")] },
      { date: "2026-03-04", sessions: [s("planned", "rest")] },
      { date: "2026-03-05", sessions: [s("planned")] },
      { date: "2026-03-06", sessions: [s("planned")] },
      { date: "2026-03-07", sessions: [] },
      { date: "2026-03-08", sessions: [s("done"), s("skipped", "swim")] },
    ];
    expect(weekStrip(days, "2026-03-05")).toEqual(["done", "missed", "rest", "today", "future", "rest", "future"]);
  });

  it("counts a past day with a skipped session as missed", () => {
    expect(weekStrip([{ date: "2026-03-02", sessions: [s("done"), s("skipped", "swim")] }], "2026-03-04")).toEqual(["missed"]);
  });

  it("checks a day once its cardio is done, whatever the lifting did", () => {
    const lifts = [s("planned", "strength"), s("planned", "lower_leg"), s("skipped", "core")];
    const day = { date: "2026-03-02", sessions: [s("done"), s("done", "bike"), ...lifts] };
    expect(weekStrip([day], "2026-03-04")).toEqual(["done"]);
    expect(weekStrip([{ ...day, sessions: [s("done"), s("planned", "bike"), ...lifts] }], "2026-03-04")).toEqual(["missed"]);
  });

  it("a lifting-only day still needs all of its sessions", () => {
    const day = (core: "planned" | "done") => ({ date: "2026-03-02", sessions: [s("done", "strength"), s(core, "core")] });
    expect(weekStrip([day("planned")], "2026-03-04")).toEqual(["missed"]);
    expect(weekStrip([day("done")], "2026-03-04")).toEqual(["done"]);
  });
});

describe("labels are Title Case", () => {
  it("phase, kind and intensity labels", () => {
    for (const v of [...Object.values(PHASE_LABEL), ...Object.values(KIND_LABEL), ...Object.values(INTENSITY_LABEL), ...Object.values(AREA_LABEL), ...Object.values(EVIDENCE_LABEL)]) {
      expect(titleCase(v), v).toBe(v);
    }
  });
});

describe("poolDisplay", () => {
  it("shows the stored length in the chosen unit", () => {
    expect(poolDisplay(22.86, "yd")).toEqual({ value: "25", unit: "yd" });
    expect(poolDisplay(22.86, "ft")).toEqual({ value: "75", unit: "ft" });
    expect(poolDisplay(25, "m")).toEqual({ value: "25", unit: "m" });
  });
});

describe("filterRules", () => {
  const rules = [
    { id: "a", area: "supplements", evidence: "consensus" as const },
    { id: "b", area: "supplements", evidence: "trial" as const },
    { id: "c", area: "strength", evidence: "consensus" as const },
  ];
  it("keeps everything for All", () => {
    expect(filterRules(rules, undefined, undefined).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });
  it("filters by area, by evidence, and by both", () => {
    expect(filterRules(rules, "supplements", undefined).map((r) => r.id)).toEqual(["a", "b"]);
    expect(filterRules(rules, undefined, "consensus").map((r) => r.id)).toEqual(["a", "c"]);
    expect(filterRules(rules, "supplements", "consensus").map((r) => r.id)).toEqual(["a"]);
  });
  it("treats an unknown area or level as All", () => {
    expect(filterRules(rules, "nope", "bogus")).toHaveLength(3);
  });
});

describe("sessionMetaLabel", () => {
  it("drops the Easy label on strength-type sessions", () => {
    expect(sessionMetaLabel("core", "easy")).toBeNull();
    expect(sessionMetaLabel("lower_leg", "easy")).toBeNull();
    expect(sessionMetaLabel("mobility", "easy")).toBeNull();
  });
  it("keeps intensity on endurance and strength sessions", () => {
    expect(sessionMetaLabel("run", "easy")).toBe("Easy");
    expect(sessionMetaLabel("bike", "z2")).toBe("Zone 2");
    expect(sessionMetaLabel("strength", "strength")).toBe("Strength");
  });
});

describe("settingsFromForm half marathon", () => {
  it("reads the date and goal pace, blank clears both", () => {
    const r = settingsFromForm(form({ ...VALID, runRaceDate: "2027-02-14", runRaceGoal: "9:30" }), CURRENT);
    expect(r.ok && r.settings.runRaceDate).toBe("2027-02-14");
    expect(r.ok && r.settings.runRaceGoalSecPerMi).toBe(570);
    const blank = settingsFromForm(form({ ...VALID }), CURRENT);
    expect(blank.ok && blank.settings.runRaceDate).toBeNull();
    expect(blank.ok && blank.settings.runRaceGoalSecPerMi).toBeNull();
  });

  it("refuses a half marathon after race day or a bad pace", () => {
    const late = settingsFromForm(form({ ...VALID, runRaceDate: "2030-01-05" }), CURRENT);
    expect(late.ok).toBe(false);
    const pace = settingsFromForm(form({ ...VALID, runRaceDate: "2027-02-14", runRaceGoal: "fast" }), CURRENT);
    expect(pace.ok).toBe(false);
  });
});

describe("swimSetLines nonstop opener", () => {
  it("shows the nonstop swim, then the reps for the rest of the main set", () => {
    const lines = swimSetLines({
      warmUpMin: 5,
      drill: null,
      rep: { downBacks: 5, distance: 250, unit: "yd", restSeconds: 25, repMin: 6 },
      mainMin: 52,
      nonstop: false,
      nonstopMin: 27,
      coolDownMin: 3,
    });
    expect(lines[1]).toBe("Main set: 27 min nonstop, then 5 down-and-backs (about 250 yd), rest 25 s. Repeat for the other 25 min");
  });
});

describe("weekCard", () => {
  const tri = { planKind: "triathlon" as const, raceDate: "2027-10-17", seasonStart: "2026-10-12" };
  const base = { index: 9, phase: "base" as const, recovery: false, gainPhase: false };

  it("the triathlon card is unchanged", () => {
    expect(weekCard(tri, base, true, "2026-12-16")).toEqual({
      cap: "Base · Week 10",
      value: 43,
      unit: "Weeks to Race Day",
      line: "Sun Oct 17",
    });
    expect(weekCard(tri, base, false, "2026-12-16").cap).toBe("Race Day");
  });

  it("a fitness week card counts weeks since the start", () => {
    const fit = { planKind: "fitness" as const, raceDate: "2027-12-20", seasonStart: "2026-12-21" };
    const meta = { index: 3, phase: "fitness", recovery: false, gainPhase: false };
    expect(weekCard(fit, meta, true, "2027-01-13")).toEqual({ cap: "Fitness Plan", value: 4, unit: "Weeks", line: `Since ${dayHeading("2026-12-21")}` });
    expect(weekCard(fit, { ...meta, index: 0 }, true, "2026-12-23").unit).toBe("Week");
    // Another week: counted from the season start, at least 1.
    expect(weekCard(fit, null, false, "2027-01-13").value).toBe(4);
    expect(weekCard(fit, null, false, "2026-12-01").value).toBe(1);
  });

  it("labels the fitness kinds", () => {
    expect([KIND_LABEL.incline_walk, KIND_LABEL.pilates, KIND_LABEL.stairmaster]).toEqual(["Incline Walk", "Pilates", "Stairmaster"]);
  });
});

describe("settingsFromForm on a fitness plan", () => {
  const FIT: PlanSettings = {
    ...CURRENT,
    planKind: "fitness",
    seasonStart: "2026-12-21",
    raceDate: "2027-12-20",
    longRideDow: 5,
    longRunDow: 6,
    restDow: 3,
    secondRestDow: 6,
    goalSec: 21_600,
    runRaceDate: "2027-05-02",
  };
  const SHOWN = { w1Start: "06:00", w1End: "07:00", restDow: "3", secondRestDow: "6", jointStatus: "caution", painMonitoring: "on" };

  it("saves without race fields and keeps the stored race values", () => {
    const r = settingsFromForm(form(SHOWN), FIT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const keep = ["raceDate", "longRideDow", "longRunDow", "poolLengthM", "poolUnit", "goalSec", "runRaceDate", "planKind"] as const;
    for (const k of keep) expect(r.settings[k], k).toEqual(FIT[k]);
    expect(r.settings.windows).toEqual([{ start: "06:00", end: "07:00" }]);
  });

  it("lets a rest day fall on a placeholder long day", () => {
    expect(settingsFromForm(form({ ...SHOWN, restDow: "5", secondRestDow: "6" }), FIT).ok).toBe(true);
  });

  it("still rejects two equal rest days", () => {
    expect(settingsFromForm(form({ ...SHOWN, restDow: "3", secondRestDow: "3" }), FIT).ok).toBe(false);
  });

  it("the triathlon form still needs a pool length", () => {
    const noPool: Record<string, string> = { ...VALID };
    delete noPool.poolLength;
    const r = settingsFromForm(form(noPool), CURRENT);
    expect(r).toEqual({ ok: false, error: "Pool length must be a positive number in yards, meters or feet" });
  });
});
