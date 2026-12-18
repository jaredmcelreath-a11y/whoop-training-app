# Plan 5: Screen Visibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Her app (fitness plan, Oura) shows only what fits her: no Strain ring, race projection,
season page, race settings or race and pace charts, and it names Oura wherever it now says WHOOP.
The owner's app (triathlon plan, WHOOP) looks exactly as it does today.

**Architecture:** One pure function, `visibility(planKind, wearable)`, decides each optional
screen piece; pages read it instead of testing plan kind or wearable themselves. Plan Settings
saves race-only fields from the stored row on a fitness plan, and validation skips race checks
there. Engine and log text that names the wearable takes its label as a parameter defaulting to
"WHOOP".

**Tech Stack:** Next.js 16 (App Router, cacheComponents), React 19, TypeScript, zod 4, Vitest
(`renderToStaticMarkup` for component tests).

**Spec:** `docs/superpowers/specs/2026-12-17-second-app-oura-fitness-design.md` (§1, §7, decision
2, decision 5). Plans 1–4 are shipped: `getWearable()` (`label`, `recoveryLabel`, `hasStrain`,
`id`), `PlanSettings.planKind`, the fitness week, the lose goal.

## Global Constraints

- The owner's app does not change: every existing test passes unchanged except mechanical
  updates (imports, an added default argument). With `planKind = "triathlon"` and
  `WEARABLE=whoop` every screen and string stays as it is today.
- Signatures may change, behavior may not (decision 2): any new parameter defaults to today's
  behavior ("WHOOP", triathlon).
- Read `node_modules/next/dist/docs/` before changing a page, `redirect` or metadata.
- No migration, no new env vars.
- Copy: "Readiness" is Oura's `recoveryLabel`; brand text comes from `wearable.label`.
- Rule catalog text (statements, caveats, citations) stays as is: it documents the evidence, and
  several rules are WHOOP-specific by design.

## Review Focus

1. She saves Plan Settings with race fields hidden: the save succeeds, keeps the stored race
   date, long days, pool and projection fields, and re-plans her week. (Task 3 test.)
2. She picks a rest day that equals a placeholder long ride or long run day (e.g. Saturday):
   no "three different days" error. Two equal rest days still fail. (Task 3 test.)
3. She opens `/plan/season` or `/projection` from an old link or bookmark: she lands on `/plan`,
   and the projection is never computed or saved for her. (Task 2 test on the guard.)
4. A triathlon plan on Oura or a fitness plan on WHOOP (not deployed, but possible): each piece
   follows its own input; strain follows the wearable, race pieces the plan. (Task 1 test.)
5. An Oura-linked cardio entry shows "Oura: …", not "WHOOP: …"; the owner's still shows
   "WHOOP: …". (Task 5 test.)

---

### Task 1: The visibility switch and Today

**Files:**
- Create: `src/lib/ui/visibility.ts`, `src/lib/ui/visibility.test.ts`
- Modify: `src/components/recovery-ring.tsx` (label prop), `src/app/page.tsx` (Today)
- Test: `src/components/recovery-ring.test.tsx` (new)

**Interfaces:**
- Produces:
  ```ts
  export type Visibility = {
    strain: boolean;            // Strain ring, strain target (wearable.hasStrain)
    raceProjection: boolean;    // Projected Finish card, /projection (triathlon)
    season: boolean;            // Season sub-nav and /plan/season (triathlon)
    raceSettings: boolean;      // race date, long days, pool, half marathon, projection inputs (triathlon)
    enduranceProgress: boolean; // Progress "Endurance" section: VO2 max, WHOOP Age, paces, power (triathlon)
    whoopWeekly: boolean;       // Log "This Week" VO2 max / WHOOP Age form (wearable.id === "whoop")
  };
  export function visibility(planKind: PlanSettings["planKind"], wearable: Pick<Wearable, "id" | "hasStrain">): Visibility;
  ```
- Produces: `RecoveryRing` gains `label?: string` (default `"Recovery"`), used in its aria-label.

- [ ] **Step 1: Write the failing tests**

`visibility.test.ts`:
- "the owner's app shows everything": `visibility("triathlon", whoop)` has every field `true`
  (`whoop = { id: "whoop", hasStrain: true }`).
- "her app hides race and WHOOP pieces": `visibility("fitness", oura)` has every field `false`
  (`oura = { id: "oura", hasStrain: false }`).
- "each piece follows its own input": `visibility("triathlon", oura)` → `strain` and
  `whoopWeekly` false, the four race fields true; `visibility("fitness", whoop)` → `strain` and
  `whoopWeekly` true, the four race fields false.

`recovery-ring.test.tsx` (`renderToStaticMarkup`):
- default label: `aria-label="Recovery 72%, …"` for `score={72} band="green"`;
- `label="Readiness"`: `aria-label` starts with `Readiness 72%`; unscored: `Readiness No Data`.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/lib/ui/visibility.test.ts src/components/recovery-ring.test.tsx`
Expected: FAIL (module not found; aria-label still "Recovery").

- [ ] **Step 3: Implement** `visibility` and the ring label, then Today in `src/app/page.tsx`:
  read `getPlanSettings` alongside the summary (it is already loaded for other pages; add it to
  the `Promise.all`), compute `const show = visibility(settings.planKind, getWearable())`, then:
  - `show.raceProjection` false → don't call `ensureWeekProjection`/`savedWeekProjection` and
    don't render the Projected Finish card;
  - `show.strain` false → don't call `getStrainTarget`, don't render `StrainRing`, and the
    skeleton's strain ring is dropped the same way (the skeleton gets `strain` as a prop; its
    caller passes `getWearable().hasStrain`, since plan settings aren't loaded yet);
  - `RecoveryRing` gets `label={getWearable().recoveryLabel}`.
  The rings row keeps its layout with two rings (check `today.module.css`; if the grid is fixed at
  three columns, make it follow the child count).

- [ ] **Step 4: Run tests and the build**

Run: `npx vitest run src/lib/ui src/components && npx tsc --noEmit`
Expected: PASS, no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/lib/ui/visibility.ts src/lib/ui/visibility.test.ts src/components/recovery-ring.tsx src/components/recovery-ring.test.tsx src/app/page.tsx src/app/today.module.css
git commit -m "feat(screens): Today hides strain and the race projection where they don't apply"
```

### Task 2: Plan pages for a fitness plan

**Files:**
- Modify: `src/lib/plan/view.ts` (`KIND_LABEL`, a `weekCard` helper), `src/app/plan/page.tsx`,
  `src/app/plan/plan-nav.tsx`, `src/app/plan/season/page.tsx`, `src/app/projection/page.tsx`
- Test: `src/lib/plan/view.test.ts`

**Interfaces:**
- Consumes: `visibility` (Task 1).
- Produces: `KIND_LABEL` gains `pilates: "Pilates"`, `incline_walk: "Incline Walk"`,
  `stairmaster: "Stairmaster"`.
- Produces: `weekCard(settings: Pick<PlanSettings, "planKind" | "raceDate" | "seasonStart">, meta: WeekMeta | null, isCurrent: boolean, today: string): { cap: string; value: number; unit: string; line: string }`.
  - Triathlon: exactly today's card (cap `"${phase} · Week ${n}"` or `"Race Day"`, value =
    weeks to race, unit `"Week to Race Day"`/`"Weeks to Race Day"`, line = `dayHeading(raceDate)`).
  - Fitness: cap `"Fitness Plan"`, value = `meta.index + 1` on the current week (else whole
    weeks since `weekStart(seasonStart)` + 1, minimum 1), unit `"Week"` when 1 else `"Weeks"`,
    line `"Since ${dayHeading(seasonStart)}"`.
- Produces: `PlanHeader` takes `season: boolean` (default `true`) and leaves the Season link out
  when false.

- [ ] **Step 1: Write the failing tests** in `view.test.ts`

- "the triathlon card is unchanged": for a triathlon setting and a base-phase meta, `weekCard`
  returns the same cap, value, unit and line the page shows today (assert literal strings for a
  made-up race date).
- "a fitness week card counts weeks since the start": `planKind: "fitness"`, `seasonStart:
  "2026-12-21"`, meta `{ index: 3, phase: "fitness", recovery: false, gainPhase: false }`,
  current → `{ cap: "Fitness Plan", value: 4, unit: "Weeks", line: "Since <dayHeading of 2026-12-21>" }`;
  index 0 → `unit: "Week"`.
- "labels the fitness kinds": `KIND_LABEL.incline_walk` is `"Incline Walk"`, `pilates`
  `"Pilates"`, `stairmaster` `"Stairmaster"`.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/lib/plan/view.test.ts`
Expected: FAIL (`weekCard` is not exported; labels missing).

- [ ] **Step 3: Implement**

- `weekCard` and the labels in `view.ts`; the Plan page renders the card from it.
- The week-meta line under the picker: on fitness, `Week ${n}` only (no phase, recovery or
  gain text).
- `/plan` passes `season={show.season}` to `PlanHeader`; so do Plan Settings and Library.
- `/plan/season` and `/projection`: after the session check, load plan settings and
  `redirect("/plan")` when `visibility(...).season` / `.raceProjection` is false, before any
  season or projection call.

- [ ] **Step 4: Run tests**

Run: `npx vitest run src/lib/plan && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/plan/view.ts src/lib/plan/view.test.ts src/app/plan src/app/projection/page.tsx
git commit -m "feat(screens): her Plan shows her weeks, not a race countdown"
```

### Task 3: Plan Settings without race fields

**Files:**
- Modify: `src/lib/plan/settings.ts` (`PlanSettingsInput` refinements), `src/lib/plan/view.ts`
  (`settingsFromForm`), `src/app/plan/settings/settings-form.tsx`, `src/app/plan/settings/page.tsx`
- Test: `src/lib/plan/view.test.ts`, `src/lib/plan/settings.test.ts`

**Interfaces:**
- Consumes: `visibility(...).raceSettings` (Task 1).
- Produces: `PlanSettingsInput` gains `planKind: z.enum(["triathlon","fitness"]).optional()`.
  On `"fitness"` the superRefine skips the race-date window and "long ride, long run and rest day
  must be three different days"; it still requires `secondRestDow !== restDow`. Without
  `planKind` or with `"triathlon"`, every check is as today.
- Produces: `settingsFromForm(f, current)` on `current.planKind === "fitness"` reads only the
  shown fields (training windows, wake time, rest days, joint status, pain side, pain monitoring,
  lifts-since) and copies `raceDate`, `longRideDow`, `longRunDow`, `poolLengthM`, `poolUnit`,
  `startSwimSecPer100Yd`, `startRunSecPerMi`, `startBikeMph`, `goalSec`, `runRaceDate`,
  `runRaceGoalSecPerMi`, `raceWetsuit` from `current`; it passes `planKind` to the parse.
- Produces: `PlanSettingsForm` takes `raceSettings: boolean`; false leaves out Race Date, Long
  ride day, Long run day, Pool Length, Half Marathon and Race Projection.

- [ ] **Step 1: Write the failing tests**

In `view.test.ts` (made-up values; `fitness` = a full `PlanSettings` with `planKind: "fitness"`,
`raceDate` one year after `seasonStart`, `longRideDow: 5`, `longRunDow: 6`, `restDow: 3`,
`secondRestDow: 6`):
- "a fitness form without race fields saves and keeps the stored race values": FormData with
  only `w1Start`/`w1End`, `restDow=3`, `secondRestDow=6`, `jointStatus`, `painMonitoring` →
  `ok: true`; `settings.raceDate`, `longRideDow`, `longRunDow`, `poolLengthM`, `goalSec` equal
  `fitness`'s.
- "a fitness rest day may fall on a placeholder long day": `restDow=5`, `secondRestDow=6` →
  `ok: true`.
- "two equal rest days still fail on fitness": `restDow=3`, `secondRestDow=3` → `ok: false`.
- "the triathlon form is unchanged": an existing triathlon case with a missing `poolLength` still
  returns the pool-length error.

In `settings.test.ts`: `updatePlanSettings(db, { planKind: "fitness", restDow: 5, secondRestDow: 6 })`
on a row whose `longRideDow` is 5 succeeds; the same patch without `planKind` (a triathlon row)
throws.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/lib/plan/view.test.ts src/lib/plan/settings.test.ts`
Expected: FAIL (pool-length error on the fitness form; "three different days" error).

- [ ] **Step 3: Implement** the schema change, the fitness branch in `settingsFromForm` (no pool
  parse, no clock parses), and the form's `raceSettings` prop (wrap the hidden fields; the page
  passes `visibility(settings.planKind, getWearable()).raceSettings`). On fitness, the Pain
  Monitoring text says "On: pain above 3/10 makes jumps and runs easier until it settles." (the
  triathlon text hard-codes 3/10 too; keep them matching).
  `updatePlanSettings` writes the merged `planKind` back unchanged (it is in the merged row).

- [ ] **Step 4: Run tests**

Run: `npx vitest run src/lib/plan src/app/plan && npx tsc --noEmit`
Expected: PASS; `settings-form.test.ts` (clock fields) still passes.

- [ ] **Step 5: Commit**

```bash
git add src/lib/plan src/app/plan/settings
git commit -m "feat(screens): her Plan Settings without race fields"
```

### Task 4: Progress and Log

**Files:**
- Modify: `src/app/progress/page.tsx`, `src/app/log/page.tsx`
- Test: `src/lib/ui/visibility.test.ts` covers the switch; this task adds no new logic beyond
  reading it.

**Interfaces:**
- Consumes: `visibility` (Task 1), `getWearable().label`.

- [ ] **Step 1: Implement**

- Progress: load plan settings; render the Endurance section only when
  `show.enduranceProgress`. Weight, scans, labs, lifts and adherence stay.
- Log: render the "This Week" (VO2 max / WHOOP Age) box only when `show.whoopWeekly`; the
  unlinked-workouts card's cap becomes `` `${getWearable().label} Workouts Missing Details` ``.

- [ ] **Step 2: Run types, lint and the build**

Run: `npx tsc --noEmit && npx eslint src/app && for i in 1 2; do DATABASE_URL="postgresql://build:check@127.0.0.1:1/none" npx next build > /tmp/b.log 2>&1 && { echo build ok; break; }; done`
Expected: no errors, "build ok".

- [ ] **Step 3: Commit**

```bash
git add src/app/progress/page.tsx src/app/log/page.tsx
git commit -m "feat(screens): Progress and Log without race and WHOOP-only pieces"
```

### Task 5: Name her wearable in text

**Files:**
- Modify: `src/lib/log/link-whoop.ts` (`formatWhoop`), `src/lib/engine/energy.ts`
  (`initialTdee`, `plannedExerciseKcal`), `src/lib/nutrition/needs.ts`,
  `src/lib/nutrition/service.ts`, `src/lib/nutrition/fuel-view.ts`, `src/lib/engine/day-timeline.ts`,
  `src/app/day/page.tsx`, `src/app/layout.tsx`, the callers of `formatWhoop`
  (`src/app/log/cardio/page.tsx`, `src/app/log/strength/[id]/page.tsx`)
- Test: `src/lib/log/link-whoop.test.ts`, `src/lib/engine/energy.test.ts`,
  `src/lib/engine/day-timeline.test.ts`, `src/lib/nutrition/service-lose.test.ts`

**Interfaces:**
- Produces (each new parameter defaults to `"WHOOP"` or `"whoop"`):
  - `formatWhoop(w, label = "WHOOP")` → `"${label}: …"`.
  - `InitialTdeeInput.sourceLabel?: string` → "Oura average daily burn over …", "N Oura days
    (fewer than 7)".
  - `plannedExerciseKcal(sessions, weightKg, history?, sourceLabel = "WHOOP")` → "(Oura)".
  - `NEED.burnOura`: the burn need with "Oura" in place of "WHOOP"; `NEED_LINK` maps it to
    `/log/scans`.
  - `getDayNutrition(db, date, now, tz, wearable: WearableId = appConfig().wearable)`: passes
    `getWearable(wearable).label` to the two engine calls and lists `NEED.burnOura` instead of
    `NEED.burn` on Oura.
  - The day-timeline input gains `wearableLabel?: string`; the three sleep-need strings and
    "From WHOOP" use it. `/day` passes `getWearable().label` and its "No WHOOP sleep need yet"
    line uses it too.
  - `layout.tsx` description: `` `Personal training dashboard built on ${getWearable().label} data.` ``

- [ ] **Step 1: Write the failing tests**

- `link-whoop.test.ts`: `formatWhoop(w, "Oura")` starts with `"Oura:"`; `formatWhoop(w)` still
  starts with `"WHOOP:"`.
- `energy.test.ts`: `initialTdee({ ...eightDays, sourceLabel: "Oura" }).reasons[0].text` starts
  with `"Oura average daily burn"`; without it, `"WHOOP average daily burn"`.
  `plannedExerciseKcal([run30], 60, { run: 10 }, "Oura").reasons[0].text` contains `"(Oura)"`.
- `day-timeline.test.ts`: an existing actual-workout case with `wearableLabel: "Oura"` shows
  `"From Oura · 30 min"`; the case without it still shows `"From WHOOP · 30 min"`.
- `service-lose.test.ts`: with no cycles, scan or estimate and `wearable = "oura"`,
  `needs` contains `NEED.burnOura` and not `NEED.burn`.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/lib/log/link-whoop.test.ts src/lib/engine src/lib/nutrition/service-lose.test.ts`
Expected: FAIL (labels still "WHOOP"; `NEED.burnOura` undefined).

- [ ] **Step 3: Implement** the parameters and pass the label at each call site listed above.

- [ ] **Step 4: Run everything**

Run: `npx vitest run && npx tsc --noEmit && npx eslint src && for i in 1 2; do DATABASE_URL="postgresql://build:check@127.0.0.1:1/none" npx next build > /tmp/b.log 2>&1 && { echo build ok; break; }; done`
Expected: all tests pass, no new lint warnings, "build ok".

- [ ] **Step 5: Commit**

```bash
git add src
git commit -m "feat(screens): name her wearable in text"
```

## Ship (after the final review; needs the owner's OK)

No migration. Squash onto `main`, push, wait for the deploy, and confirm the owner's Today,
Plan, Plan Settings, Season, Projection, Progress, Log and Day pages still load (200 or the
login redirect).

## Left for later

- Rule catalog text that names WHOOP (recovery bands, strain target, sleep timing, initialTdee):
  evidence documentation, unchanged. Her Why sheets may say WHOOP where a rule is about WHOOP.
- Plan Library's "Minimum WHOOP days" param label.
- A visual check of her screens: plan 6, once her deployment exists and she signs in.
