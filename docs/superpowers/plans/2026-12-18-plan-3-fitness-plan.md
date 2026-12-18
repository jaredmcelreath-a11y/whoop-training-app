# Plan 3: Fitness Plan Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `fitness` plan kind that builds a fixed weekly pattern (three lifts, incline walks,
Stairmaster, Pilates) around the rest days, adapts it daily to readiness, and lets her log and
complete the new session kinds, while the owner's triathlon plan is untouched.

**Architecture:** `plan_settings.plan_kind` (default `triathlon`) picks the week builder. A new
pure `buildFitnessWeek` (its own file) places sessions; a pure `fitnessCardioMin` sets walk and
Stairmaster minutes from her own completion history. The plan service dispatches on
`planKind` in generation, regeneration and `ensureWeek`, and the fitness path never touches the
season calendar. `adapt()`, completion matching and cardio logging learn the three new kinds.

**Tech Stack:** Next.js 16 (App Router), TypeScript, Drizzle (PGlite tests, Neon prod), zod 4,
Vitest.

**Spec:** `docs/superpowers/specs/2026-12-17-second-app-oura-fitness-design.md` (§5, decisions 1,
5, 7). Plan 1 (wearable layer and config) and plan 2 (Oura connection) are shipped.

## Global Constraints

- The owner's app does not change behavior: every existing test passes unchanged, except
  mechanical updates (imports, an added default argument, an added field in a whole-object
  `toEqual`). A test whose expected values would change is a red flag: stop and rule.
- Migrations are additive and safe on the owner's live database: `plan_kind text not null default
  'triathlon'`. No data rewrites.
- Rules catalog policy: every number a rule's statement or UI text states comes from its params;
  each rule cites its evidence; `why` ≤ 120 characters; required params listed in `REQUIRED` in
  `catalog.test.ts`; evidence equals the strongest non-context citation; verify every new
  citation URL with `curl -sIL -o /dev/null -w '%{http_code}'` (expect 200, or a 403 from a
  publisher that blocks curl, noted in the ledger).
- New kinds: `pilates`, `incline_walk`, `stairmaster` on planned sessions; `incline_walk`,
  `stairmaster` on cardio entries. Kind columns are plain `text` (TS-only enums): no migration
  for them.
- Her expected week, rest Thursday and Sunday (dow 3 and 6, Monday = 0): Mon Upper A + incline
  walk · Tue Pilates · Wed Lower · Thu rest · Fri Upper B + incline walk · Sat Stairmaster · Sun
  rest (the owner chose this on 2026-12-18).
- Default lengths: lift = `week.template.strengthMin` (50), incline walk 20 min, Stairmaster 25
  min, Pilates 50 min.
- No recovery weeks, tapers or phases on the fitness path; no core or lower-leg blocks.
- Lift plus walk = two rows on the same day (slot 0 the lift, slot 1 the walk).
- New UI choices (the extra cardio kinds in the log form) appear only when `planKind ===
  "fitness"`. Hiding triathlon screens is plan 5, not this plan.
- Next.js: read `node_modules/next/dist/docs/` before touching a page or server action.
- Test fixtures use made-up numbers. No owner or wife health data in the repo.

## Review Focus

1. **A mid-week rebuild of a fitness week** (rest days changed on Wednesday after Monday's Upper
   A was done): refills only free days and never plans a second Upper A, a second Stairmaster or
   a second Pilates that week. Pinned in Task 5.
2. **The first fitness week starts mid-week or after `seasonStart`:** weeks ending before the
   week of `seasonStart` get no rows; `ensureWeek` never throws on them. Pinned in Task 5.
3. **Cardio step on a rebuild:** a provisional or mid-week rebuild never steps the minutes a
   second time, and the step never passes the ceiling. Pinned in Task 3 and Task 5.
4. **One rest day** (`secondRestDow` null, six training days): still exactly three lifts, two
   walks, one Stairmaster, one Pilates, and the free day gets a rest row. Pinned in Task 2.
5. **Completion crossing kinds:** a logged run never completes an incline walk; a Pilates session
   is never completed by a cardio entry; an Oura or WHOOP `walking` workout completes an open
   incline walk. Pinned in Task 5.

---

### Task 1: Plan kind, session kinds and their small maps

**Files:**
- Modify: `src/db/schema.ts` (planSettings, SessionKind, plannedSessions.kind enum,
  cardioEntries.kind enum)
- Create: `drizzle/0024_*.sql` (generated)
- Modify: `src/lib/plan/settings.ts` (PlanSettings.planKind, toSettings)
- Modify: `src/lib/engine/week.ts:13` (DraftKind)
- Modify: `src/components/icon.tsx` (three icons, ICON_FOR_KIND)
- Modify: `src/lib/engine/rules/catalog.ts` (`ExerciseKind` type and `defaultMet` of the
  exercise-kcal rule)
- Modify: `src/lib/plan/today-view.ts` (sessionLogHref, parseCardioKind)
- Test: `src/lib/plan/settings.test.ts`, `src/lib/engine/energy.test.ts`,
  `src/lib/plan/today-view.test.ts`

**Interfaces:**
- Produces: `PlanSettings.planKind: "triathlon" | "fitness"`; `SessionKind` and `DraftKind`
  gain `"pilates" | "incline_walk" | "stairmaster"`; `cardio_entries.kind` TS enum gains
  `"incline_walk" | "stairmaster"`; `IconName` gains `"walk" | "stairs" | "pilates"`;
  `sessionLogHref("incline_walk") === "/log/cardio?kind=incline_walk"`,
  `sessionLogHref("stairmaster") === "/log/cardio?kind=stairmaster"`,
  `sessionLogHref("pilates") === null`; `parseCardioKind` returns
  `"run" | "bike" | "swim" | "incline_walk" | "stairmaster"`.

- [ ] **Step 1: Write the failing tests**

```ts
// settings.test.ts
it("defaults planKind to triathlon and reads fitness", async () => {
  expect((await getPlanSettings(db, NOW, TZ)).planKind).toBe("triathlon");
  await db.update(planSettings).set({ planKind: "fitness" });
  expect((await getPlanSettings(db, NOW, TZ)).planKind).toBe("fitness");
});
// energy.test.ts
it("has MET defaults for the fitness kinds", () => {
  const { defaultMet } = RULES["nutrition.exerciseKcal"].params;
  expect([defaultMet.incline_walk, defaultMet.stairmaster, defaultMet.pilates]).toEqual([8.0, 9.0, 3.0]);
});
// today-view.test.ts
it("links the fitness cardio kinds to the cardio log and leaves Pilates to a check", () => {
  expect(sessionLogHref("incline_walk")).toBe("/log/cardio?kind=incline_walk");
  expect(sessionLogHref("stairmaster")).toBe("/log/cardio?kind=stairmaster");
  expect(sessionLogHref("pilates")).toBeNull();
  expect(parseCardioKind("stairmaster")).toBe("stairmaster");
  expect(parseCardioKind("rowing")).toBe("run");
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run src/lib/plan/settings.test.ts src/lib/engine/energy.test.ts src/lib/plan/today-view.test.ts`
Expected: FAIL (planKind undefined, MET undefined, href null).

- [ ] **Step 3: Implement**

- `planSettings.planKind: text("plan_kind", { enum: ["triathlon", "fitness"] }).notNull().default("triathlon")`; generate the migration with `DATABASE_URL="postgresql://x:y@127.0.0.1:1/none" npx drizzle-kit generate` and check it is a single `ALTER TABLE "plan_settings" ADD COLUMN "plan_kind" text DEFAULT 'triathlon' NOT NULL`.
- MET values from the 2024 Compendium the rule already cites: incline walk = "walking, 2.9–3.5 mph, uphill 6–15% grade" (8.0), Stairmaster = "stair-treadmill ergometer, general" (9.0), Pilates = "Pilates, general" (3.0). Check each code on pacompendium.com; if the current edition's value differs, use it and ledger the ruling. Mention the three in the rule's caveat only if the caveat lists per-kind sources.
- Icons: simple single-color line SVGs in the file's existing style (a walking figure on a slope, steps, a person on a mat). `ICON_FOR_KIND`: incline_walk → walk, stairmaster → stairs, pilates → pilates.
- `updatePlanSettings` must not touch `plan_kind` (it is set by the seed in plan 6).

- [ ] **Step 4: Run the tests, tsc and the full suite**

Run: `npx vitest run src/lib/plan src/lib/engine && npx tsc --noEmit && npx vitest run`
Expected: PASS; tsc points at every exhaustive map of kinds and each gets its new entries.

- [ ] **Step 5: Commit** — `feat(fitness): plan kind and the new session kinds`

---

### Task 2: The fitness week builder

**Files:**
- Create: `src/lib/engine/week-fitness.ts`, `src/lib/engine/week-fitness.test.ts`
- Modify: `src/lib/engine/rules/catalog.ts` (rule `fitness.week`), `src/lib/engine/rules/catalog.test.ts` (`REQUIRED`)

**Interfaces:**
- Consumes: `PlannedSessionDraft`, `StrengthTemplate` from `week.ts`; `RULES`.
- Produces:
  - `type FitnessCardioKind = "incline_walk" | "stairmaster"`
  - `type BuildFitnessWeekInput = { weekStart: string; settings: Pick<PlanSettings, "restDow" | "secondRestDow" | "jointStatus">; cardioMin: Record<FitnessCardioKind, number> }`
  - `buildFitnessWeek(input: BuildFitnessWeekInput): PlannedSessionDraft[]` — one or more rows per day, every day of the week present.
  - `fitnessTitle(kind: FitnessCardioKind | "pilates", min: number): string` → `"Incline walk 20 min"`, `"Stairmaster 25 min"`, `"Pilates 50 min"`.
- Rule `fitness.week`: params `{ liftsPerWeek: 3, pilatesMin: 50, fullWeekDays: 5 }`, evidence
  `practice`, citations `[ctx(ACSM_2026)]`. Statement: "3 lifts a week (Upper A, Lower, Upper B)
  as evenly spaced as the rest days allow, with Lower in the middle and an incline walk after each
  upper lift. The Stairmaster avoids the days next to Lower when another day is free, and Pilates
  (50 min) takes another day. With fewer than 5 training days, the Stairmaster goes first, then
  Pilates." Why: "Spaced lifts give each muscle group time to recover, and her legs stay fresh for
  the Lower day."

Placement (the algorithm the tests pin):
1. Training days T = dows 0–6 not in {restDow, secondRestDow}.
2. Lift days: of all 3-day subsets of T, the ones with the largest minimum gap between
   consecutive chosen days, counting the wrap gap `7 − last + first`; ties go to the
   lexicographically smallest. First = Upper A, middle = Lower, last = Upper B. With fewer than 3
   training days, the first |T| of [Upper A, Lower, Upper B] go on T in order.
3. Remaining R = T − lift days (|R| ≥ 2 exactly when |T| ≥ `fullWeekDays`). With |R| ≥ 2, the
   Stairmaster takes the earliest day of R that is not Lower ± 1 (no wrap across weeks), else
   the earliest day of R, and Pilates takes the earliest day of R left. With |R| = 1 the
   Stairmaster is dropped and Pilates takes that day; with |R| = 0 both are dropped. (Today's two
   rest-day settings always leave |T| ≥ 5; the short cases are for safety.)
4. Each upper lift day gets an incline walk in slot 1. Any training day left empty gets a rest
   row.

Rows: lift `{ kind: "strength", title: "Upper A" | "Lower" | "Upper B", durationMin: week.template.strengthMin, intensity: "strength", details: { template, window: 0, plyo?: true }, ruleIds: ["strength.frequency", "fitness.week"] }` (Lower gets `plyo: true` when the joint status allows it, the same test `buildWeek` uses); walk and Stairmaster `{ intensity: "z2", details: { window: 0 }, ruleIds: ["fitness.cardio", "fitness.week"] }` with `durationMin` from `cardioMin`; Pilates `{ intensity: "easy", durationMin: pilatesMin, details: { window: 0 }, ruleIds: ["fitness.week"] }`; rest `{ kind: "rest", title: "Rest", durationMin: 0, intensity: "easy", details: {}, ruleIds: ["fitness.week"] }`.

- [ ] **Step 1: Write the failing tests**

```ts
const day = (rows: PlannedSessionDraft[], date: string) =>
  rows.filter((r) => r.localDate === date).map((r) => `${r.slot}:${r.kind}:${r.title}:${r.durationMin}`);
const MIN = { incline_walk: 20, stairmaster: 25 };
const S = (restDow: number, secondRestDow: number | null) => ({ restDow, secondRestDow, jointStatus: "unrestricted" as const });

it("lays out her week with rest Thursday and Sunday", () => {
  const w = buildFitnessWeek({ weekStart: "2026-12-21", settings: S(3, 6), cardioMin: MIN });
  expect(day(w, "2026-12-21")).toEqual(["0:strength:Upper A:50", "1:incline_walk:Incline walk 20 min:20"]);
  expect(day(w, "2026-12-22")).toEqual(["0:pilates:Pilates 50 min:50"]);
  expect(day(w, "2026-12-23")).toEqual(["0:strength:Lower:50"]);
  expect(day(w, "2026-12-24")).toEqual(["0:rest:Rest:0"]);
  expect(day(w, "2026-12-25")).toEqual(["0:strength:Upper B:50", "1:incline_walk:Incline walk 20 min:20"]);
  expect(day(w, "2026-12-26")).toEqual(["0:stairmaster:Stairmaster 25 min:25"]);
  expect(day(w, "2026-12-27")).toEqual(["0:rest:Rest:0"]);
  expect(w.find((r) => r.title === "Lower")?.details.plyo).toBe(true);
});

it("with rest Monday and Thursday: lifts Tue, Fri, Sun; Stairmaster Wed; Pilates Sat", () => {
  const w = buildFitnessWeek({ weekStart: "2026-12-21", settings: S(0, 3), cardioMin: MIN });
  expect(day(w, "2026-12-22")[0]).toBe("0:strength:Upper A:50");
  expect(day(w, "2026-12-23")).toEqual(["0:stairmaster:Stairmaster 25 min:25"]);
  expect(day(w, "2026-12-25")).toEqual(["0:strength:Lower:50"]);
  expect(day(w, "2026-12-26")).toEqual(["0:pilates:Pilates 50 min:50"]);
  expect(day(w, "2026-12-27")[0]).toBe("0:strength:Upper B:50");
});

it("with one rest day (Sunday): the same sessions, and the free Thursday is a rest row", () => {
  const w = buildFitnessWeek({ weekStart: "2026-12-21", settings: S(6, null), cardioMin: MIN });
  const kinds = w.map((r) => r.kind).sort();
  expect(kinds).toEqual(["incline_walk", "incline_walk", "pilates", "rest", "rest", "stairmaster", "strength", "strength", "strength"]);
  expect(day(w, "2026-12-24")).toEqual(["0:rest:Rest:0"]);
  expect(day(w, "2026-12-26")).toEqual(["0:stairmaster:Stairmaster 25 min:25"]);
});

it("uses the given cardio minutes and no plyo when joint status rules it out", () => {
  const w = buildFitnessWeek({ weekStart: "2026-12-21", settings: { ...S(3, 6), jointStatus: "restricted" }, cardioMin: { incline_walk: 25, stairmaster: 30 } });
  expect(w.filter((r) => r.kind === "incline_walk").map((r) => r.durationMin)).toEqual([25, 25]);
  expect(w.find((r) => r.kind === "stairmaster")?.durationMin).toBe(30);
  expect(w.find((r) => r.title === "Lower")?.details.plyo).toBeUndefined();
});

it("rejects a weekStart that is not a Monday", () => {
  expect(() => buildFitnessWeek({ weekStart: "2026-12-22", settings: S(3, 6), cardioMin: MIN })).toThrow(RangeError);
});
```

Also add the catalog row: `"fitness.week": ["liftsPerWeek", "pilatesMin", "fullWeekDays"]` in `REQUIRED`.

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run src/lib/engine/week-fitness.test.ts src/lib/engine/rules/catalog.test.ts`
Expected: FAIL ("Cannot find module './week-fitness'", missing rule).

- [ ] **Step 3: Implement `buildFitnessWeek` and `fitnessTitle` in `src/lib/engine/week-fitness.ts`, and the rule.** Reuse `week.ts`'s Monday check (export it if needed) and its plyo-allowed logic (factor a small exported helper `plyoAllowed(jointStatus)` out of `buildWeek` without changing it).

- [ ] **Step 4: Run them and the full suite**

Run: `npx vitest run src/lib/engine && npx vitest run`
Expected: PASS.

- [ ] **Step 5: Commit** — `feat(fitness): place her week around the rest days`

---

### Task 3: Steady cardio minutes

**Files:**
- Modify: `src/lib/engine/week-fitness.ts`, `src/lib/engine/week-fitness.test.ts`
- Modify: `src/lib/engine/rules/catalog.ts` (rule `fitness.cardio`, source `GARBER_2011`), `catalog.test.ts` (`REQUIRED`)

**Interfaces:**
- Produces: `fitnessCardioMin(kind: FitnessCardioKind, past: readonly { localDate: string; durationMin: number; done: boolean }[], weekStart: string): number`. `past` is that kind's stored rows dated before both `weekStart` and today, oldest first (the caller filters).
- Rule `fitness.cardio`: params `{ startMin: { incline_walk: 20, stairmaster: 25 }, stepMin: 5, everyWeeks: 6, minCompletion: 0.9, maxMin: { incline_walk: 30, stairmaster: 35 } }`, evidence `practice`, citations `[ctx(GARBER_2011)]` where `GARBER_2011` = Garber CE et al. 2011, "Quantity and quality of exercise for developing and maintaining cardiorespiratory, musculoskeletal, and neuromotor fitness in apparently healthy adults: guidance for prescribing exercise", Med Sci Sports Exerc 43(7):1334-59, doi `10.1249/MSS.0b013e318213fefb`, evidence `consensus`. Statement: "Incline walks start at 20 min and the Stairmaster at 25 min. After 6 weeks with at least 90% of those sessions done, each grows by 5 min, at most once every 6 weeks, up to 30 and 35 min." Why: "Steady cardio helps fat loss and health; it grows only while she keeps up, and slowly." Caveat: ACSM advises gradual progression; the 6-week cadence and the 90% bar are this app's slower choice, at the owner's request.

Algorithm: `base` = the last past row's minutes, else `startMin[kind]`, capped at `maxMin[kind]`. `heldFrom` = the date of the first row of the trailing run of rows at `base`. `windowFrom = weekStart − 7 × everyWeeks` days. Step only when past is non-empty, `heldFrom ≤ windowFrom`, and the share of `done` rows dated ≥ `windowFrom` is ≥ `minCompletion`; the step is `min(base + stepMin, maxMin[kind])`.

- [ ] **Step 1: Write the failing tests**

```ts
// Made-up history: two walks a week (Mon, Fri), oldest first, before 2027-02-01 (a Monday).
const walks = (weeks: number, min: number, doneOf = (_i: number) => true, end = "2027-02-01") =>
  Array.from({ length: weeks * 2 }, (_, i) => ({
    localDate: addDays(end, -7 * weeks + Math.floor(i / 2) * 7 + (i % 2 ? 4 : 0)),
    durationMin: min,
    done: doneOf(i),
  }));

it("starts at the rule's minutes", () => {
  expect(fitnessCardioMin("incline_walk", [], "2027-02-01")).toBe(20);
  expect(fitnessCardioMin("stairmaster", [], "2027-02-01")).toBe(25);
});
it("steps 5 min after 6 weeks with at least 90% done", () => {
  expect(fitnessCardioMin("incline_walk", walks(6, 20), "2027-02-01")).toBe(25);
});
it("holds below 90% done", () => {
  expect(fitnessCardioMin("incline_walk", walks(6, 20, (i) => i > 1), "2027-02-01")).toBe(20); // 10 of 12
});
it("holds before 6 weeks at the current minutes", () => {
  expect(fitnessCardioMin("incline_walk", walks(5, 20), "2027-02-01")).toBe(20);
  const stepped = [...walks(6, 20, undefined, "2027-01-18"), ...walks(2, 25)];
  expect(fitnessCardioMin("incline_walk", stepped, "2027-02-01")).toBe(25);
});
it("never passes the ceiling", () => {
  expect(fitnessCardioMin("incline_walk", walks(6, 30), "2027-02-01")).toBe(30);
  expect(fitnessCardioMin("stairmaster", walks(6, 33), "2027-02-01")).toBe(35);
});
```

Add `"fitness.cardio": ["startMin", "stepMin", "everyWeeks", "minCompletion", "maxMin"]` to `REQUIRED`.

- [ ] **Step 2: Run them and watch them fail** — `npx vitest run src/lib/engine/week-fitness.test.ts src/lib/engine/rules/catalog.test.ts`; Expected: FAIL.
- [ ] **Step 3: Implement `fitnessCardioMin` and the rule; verify the Garber DOI with curl.**
- [ ] **Step 4: Run** `npx vitest run src/lib/engine` — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(fitness): steady cardio that grows slowly when she keeps up`

---

### Task 4: Adapting the new kinds

**Files:**
- Modify: `src/lib/engine/adapt.ts`, `src/lib/engine/adapt.test.ts`

**Interfaces:**
- Consumes: `fitnessTitle` from Task 2.
- Behavior (owner's kinds untouched):
  - Incline walk and Stairmaster ("fitness cardio"): red day → intensity `z1`, minutes
    `shrink(min, recovery.redSwap.maxMin)`, title from `fitnessTitle`, reason `Recovery {score}%
    (red) — easy {min} min`; low streak → cut by `recovery.lowStreak.volumeFactor` like endurance,
    same reason text pattern as endurance; yellow or trend → no change, reason noted with
    "already easy, keep the full session" (unchanged = `adjusted` false).
  - Pilates: unchanged on every color; a pain hold or restricted joint status marks it
    `details.optional = true` with the hold's reason (in `painStep`, so `applyPainHold` gets it
    too).
  - A fitness `strength` row on red becomes mobility exactly as today's strength rows do.

- [ ] **Step 1: Write the failing tests** — in `adapt.test.ts`, with made-up readiness objects
  built the way the file already builds them:

```ts
const walk = draft({ kind: "incline_walk", title: "Incline walk 20 min", durationMin: 20, intensity: "z2" });
const stair = draft({ kind: "stairmaster", title: "Stairmaster 25 min", durationMin: 25, intensity: "z2" });
const pilates = draft({ kind: "pilates", title: "Pilates 50 min", durationMin: 50, intensity: "easy" });

it("red: fitness cardio goes easy and capped; Pilates stays", () => {
  const out = adapt([walk, stair, pilates], red()).sessions;
  const cap = RULES["recovery.redSwap"].params.maxMin;
  expect(out[1]).toMatchObject({ intensity: "z1", durationMin: Math.min(25, cap), adjusted: true });
  expect(out[2]).toMatchObject({ kind: "pilates", durationMin: 50, adjusted: false });
});
it("yellow: fitness cardio keeps its full length", () => {
  const out = adapt([walk, stair], yellow()).sessions;
  expect(out.map((s) => [s.durationMin, s.adjusted])).toEqual([[20, false], [25, false]]);
});
it("low streak cuts fitness cardio like endurance", () => {
  const f = RULES["recovery.lowStreak"].params.volumeFactor;
  expect(adapt([stair], lowStreak()).sessions[0].durationMin).toBe(Math.round(25 * f));
});
it("a pain hold makes Pilates optional", () => {
  const out = applyPainHold([pilates], { painHold: HOLD, jointRestricted: false }).sessions;
  expect(out[0].details.optional).toBe(true);
});
```

(`draft`, `red`, `yellow`, `lowStreak`, `HOLD` follow the helpers already in the file; add the
missing ones there.)

- [ ] **Step 2: Run and watch them fail** — `npx vitest run src/lib/engine/adapt.test.ts`
- [ ] **Step 3: Implement** with a `FITNESS_CARDIO` set beside `ENDURANCE`; keep the steps'
  order and monotonicity (never longer, never harder).
- [ ] **Step 4: Run** `npx vitest run src/lib/engine` — Expected: PASS, every existing adapt test
  unchanged.
- [ ] **Step 5: Commit** — `feat(fitness): adapt walks, Stairmaster and Pilates to readiness`

---

### Task 5: The plan service on a fitness plan

**Files:**
- Modify: `src/lib/plan/service.ts`
- Modify: `src/lib/log/link-whoop.ts` (sports for the new kinds)
- Test: create `src/lib/plan/service-fitness.test.ts`

**Interfaces:**
- Consumes: `buildFitnessWeek`, `fitnessCardioMin`, `FitnessCardioKind` (Tasks 2–3);
  `PlanSettings.planKind` (Task 1).
- Produces:
  - In `link-whoop.ts`: `export const PLAN_SPORTS: Record<"incline_walk" | "stairmaster" | "pilates", string[]> = { incline_walk: ["walking"], stairmaster: ["stairmaster"], pilates: ["pilates"] }` — WHOOP sport slugs and Oura activity names. `"walking"` is confirmed for Oura (sandbox); grep Oura's OpenAPI description of `workout.activity` for stair and Pilates names and add any it lists; ledger what you found. Never add the generic `"activity"`. If the OpenAPI names Oura's strength-training activity, add it to `SPORTS.strength` too (spec decision 7; WHOOP never sends Oura's names, so the owner's matching is unaffected).
  - `generateWeek` dispatches: `settings.planKind === "fitness"` → `generateFitnessWeek(db, ws, settings, today, tz, now)`, which never calls `seasonCalendar`, `weeklyTargets`, `loadWeekHistory` or the long-run/swim lookups.
  - `generateFitnessWeek`: returns `[]` when `ws` is before `weekStartOf(settings.seasonStart)`; week index = whole weeks since that Monday; `details.week = { index, phase: "fitness", recovery: false, gainPhase: false }`; `cardioMin` from `fitnessCardioMin` per kind over that kind's stored rows dated before both `ws` and today (`done` = status `done` or a `completedRef`); strength prescriptions via `prescribe(items, hist, { recoveryWeek: false, taper: false, jointStatus }, increments)` as today.
  - `ensureWeek` and `replaceFrom` take the fitness path when `planKind === "fitness"`: no calendar, no targets, no `withinTargets` check. A rebuild fills only days ≥ from with no kept rows, and drops a strength draft whose template a kept row of that week already has, the incline walk on a day whose lift was dropped, and a Stairmaster or Pilates draft when a kept row of that kind exists that week.
  - `markCompletion` also opens `incline_walk`, `stairmaster` and `pilates` rows: cardio entries of the same kind complete walks and Stairmaster (`cardio:<id>`); unlinked wearable workouts whose `sport_name` is in `PLAN_SPORTS[kind]` complete all three (`whoop:<id>`, the existing ref prefix). Nothing else changes for the four existing kinds.

- [ ] **Step 1: Write the failing tests** (PGlite; settings row updated to `planKind: "fitness"`, rest 3 and 6, `seasonStart` a Monday; made-up data)

```ts
vi.mock("@/lib/engine/season", async (orig) => {
  const real = await orig<typeof import("@/lib/engine/season")>();
  return { ...real, seasonCalendar: vi.fn(real.seasonCalendar) };
});

it("builds her week without touching the season calendar", async () => {
  await ensureWeek(db, "2026-12-21", NOW, TZ);
  const rows = await weekRows("2026-12-21");
  expect(rows.map((r) => `${r.localDate.slice(8)}:${r.kind}`)).toEqual([
    "21:strength", "21:incline_walk", "22:pilates", "23:strength", "24:rest", "25:strength", "25:incline_walk", "26:stairmaster", "27:rest",
  ]);
  expect(rows[0].details).toMatchObject({ template: "upperA", week: { phase: "fitness", recovery: false } });
  expect(seasonCalendar).not.toHaveBeenCalled();
});

it("writes no rows for a week before the season start", async () => {
  expect(await ensureWeek(db, "2026-12-14", NOW, TZ)).toBe(false);
});

it("steps the walk once after 6 weeks of walks done, and a rebuild doesn't step again", async () => {
  // seed 12 done incline_walk rows (20 min) over the 6 weeks before 2027-02-01, then:
  await ensureWeek(db, "2027-02-01", AT("2027-02-01T08:00"), TZ);
  expect(minutesOf("incline_walk", "2027-02-01")).toEqual([25, 25]);
  await regenerateFuture(db, "2027-02-03", AT("2027-02-03T08:00"), TZ);
  expect(minutesOf("incline_walk", "2027-02-01")).toEqual([25, 25]);
});

it("a mid-week rebuild after Monday's Upper A never plans a second Upper A, Stairmaster or Pilates", async () => {
  // week built; Monday's lift marked done; rest days changed to Tuesday and Sunday; regenerateFuture from Wednesday
  const kinds = (await weekRows(WS)).map((r) => (r.kind === "strength" ? (r.details as { template: string }).template : r.kind));
  expect(kinds.filter((k) => k === "upperA")).toHaveLength(1);
  expect(kinds.filter((k) => k === "stairmaster").length).toBeLessThanOrEqual(1);
  expect(kinds.filter((k) => k === "pilates").length).toBeLessThanOrEqual(1);
});

it("completes walks, Stairmaster and Pilates from the right activities only", async () => {
  // Monday: a logged run and an Oura "walking" workout; Tuesday: a logged stairmaster cardio entry
  // (on the Pilates day) and an Oura "pilates" workout
  await markCompletion(db, "2026-12-21", TZ);
  await markCompletion(db, "2026-12-22", TZ);
  expect(statusOf("2026-12-21", "incline_walk")).toMatchObject({ status: "done", completedRef: expect.stringMatching(/^whoop:/) });
  expect(statusOf("2026-12-22", "pilates")).toMatchObject({ status: "done", completedRef: expect.stringMatching(/^whoop:/) });
  // the logged run completed nothing on Monday; the stairmaster entry completed nothing on Tuesday
});
```

Write `weekRows`, `minutesOf`, `statusOf`, `AT` as small helpers in the test file.

- [ ] **Step 2: Run and watch them fail** — `npx vitest run src/lib/plan/service-fitness.test.ts`
- [ ] **Step 3: Implement** the dispatch and the fitness generation/rebuild/completion paths in `service.ts` and `PLAN_SPORTS` in `link-whoop.ts`. Keep every triathlon code path byte-for-byte where possible: branch at the top of `generateWeek`, `ensureWeek` and inside `replaceFrom`'s per-week loop.
- [ ] **Step 4: Run** `npx vitest run src/lib/plan && npx vitest run && npx tsc --noEmit` — Expected: PASS, `service.test.ts` unchanged.
- [ ] **Step 5: Commit** — `feat(fitness): generate, rebuild and complete her week`

---

### Task 6: Logging incline walks and Stairmaster

**Files:**
- Modify: `src/lib/log/validate.ts` (`CardioInput`), `src/lib/log/cardio.ts` (`cardioFormToInput`, labels, `cardioParts`), `src/lib/log/link-whoop.ts` (`findWhoopMatch` kind type)
- Modify: `src/app/log/cardio/page.tsx`, `src/app/log/cardio/cardio-form.tsx`, `src/app/log/cardio/actions.ts`
- Test: `src/lib/log/cardio.test.ts`, `src/lib/log/validate.test.ts`, `src/lib/log/link-whoop.test.ts`

**Interfaces:**
- `CardioInput.kind`: `"swim" | "run" | "bike" | "incline_walk" | "stairmaster"`. Units: incline walk `["mi", "km"]` (distance optional, max 50 km), Stairmaster `["mi"]` with distance always null. Both are indoor. Incline % is kept for a treadmill run and for an incline walk.
- `cardioParts` titles: `"Incline walk · 30 min · 12% incline"` (incline shown when set, distance when set), `"Stairmaster · 25 min"`.
- `findWhoopMatch(db, kind: LinkKind | "incline_walk" | "stairmaster", start, end)` looks up `SPORTS[kind]` for the old kinds and `PLAN_SPORTS[kind]` for the new ones.
- The cardio page passes `kinds` to the form: `["run", "bike", "swim"]` on a triathlon plan (today's form, unchanged), `["incline_walk", "stairmaster", "run", "bike", "swim"]` on a fitness plan; the form's default kind is the first of `kinds` unless `?kind=` names one of them.

- [ ] **Step 1: Write the failing tests**

```ts
it("reads an incline walk with incline and no watts", () => {
  const r = cardioFormToInput(form({ kind: "incline_walk", startedAt: "2026-12-21T07:00", durationMin: "30", inclinePct: "12", avgWatts: "150" }), TZ);
  expect(r.success && [r.data.kind, r.data.inclinePct, r.data.avgWatts, r.data.indoor]).toEqual(["incline_walk", 12, null, true]);
});
it("reads a Stairmaster with no distance", () => {
  const r = cardioFormToInput(form({ kind: "stairmaster", startedAt: "2026-12-21T07:00", durationMin: "25", distance: "2" }), TZ);
  expect(r.success && [r.data.kind, r.data.distance, r.data.indoor]).toEqual(["stairmaster", null, true]);
});
it("names the new kinds", () => {
  expect(cardioParts({ kind: "incline_walk", durationS: 1800, distanceM: null, avgWatts: null, inclinePct: 12 }).title).toBe("Incline walk · 30 min · 12% incline");
  expect(cardioParts({ kind: "stairmaster", durationS: 1500, distanceM: null, avgWatts: null }).title).toBe("Stairmaster · 25 min");
});
it("matches a logged incline walk to a walking workout", async () => {
  // insert a made-up workouts row sport_name "walking" overlapping the entry
  expect(await findWhoopMatch(db, "incline_walk", START, END)).toBe("w-walk");
});
```

(Adjust `cardioParts`'s `Pick` to include `inclinePct` if needed; existing titles must not change.)

- [ ] **Step 2: Run and watch them fail** — `npx vitest run src/lib/log`
- [ ] **Step 3: Implement**; read `node_modules/next/dist/docs/` for any page or server-action API you touch. The form shows the incline field for an incline walk and no distance field for the Stairmaster.
- [ ] **Step 4: Run** `npx vitest run && npx tsc --noEmit && npx eslint src`, then the build check `for i in 1 2; do DATABASE_URL="postgresql://build:check@127.0.0.1:1/none" npx next build > /tmp/b.log 2>&1 && { echo build ok; break; }; done` — Expected: all pass, `build ok`.
- [ ] **Step 5: Commit** — `feat(fitness): log incline walks and Stairmaster`

---

## Ship (after the final review; each needs the owner's OK)

1. Apply migration 0024 to the owner's prod database (`npx tsx --env-file=.env.production.local scripts/migrate.ts`). Her database doesn't exist until plan 6.
2. Squash the branch onto `main`, push, wait for the deploy, and confirm the owner's Today, Plan and Log pages still load (status 200 or the login redirect) and his week is unchanged.
