# Plan 4: Lose Goal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A third body goal, `lose`, that sets a calorie target 0.5% of bodyweight a week below
the burn estimate, raises protein, never undercuts the energy-availability floor, and shows the
weight trend against that rate on Progress, while the owner's gain and recomp goals are untouched.

**Architecture:** `nutrition_settings.body_goal` gains `'lose'` (a TS-only enum: no migration).
A new rule `nutrition.loseRate` holds the rate and the protein dose. The pure engine
(`weeklyGainPct`, `weeklyCalorieTarget`, `dayTargets`) learns the goal; the nutrition service and
the Progress loader pass it through, stop reading the season calendar on a fitness plan, and
apply the deficit whatever the season week.

**Tech Stack:** Next.js 16 (App Router), TypeScript, Drizzle (PGlite tests, Neon prod), zod 4,
Vitest.

**Spec:** `docs/superpowers/specs/2026-12-17-second-app-oura-fitness-design.md` (§6, decision 6).
Plans 1–3 (wearable layer, Oura connection, fitness plan) are shipped.

## Global Constraints

- The owner's app does not change behavior: every existing test passes unchanged, except
  mechanical updates (imports, an added default argument, an added field in a whole-object
  `toEqual`). A test whose expected values would change is a red flag: stop and rule.
- No migration: `body_goal` is `text` with a TS-only enum (0022 added it without a check).
  `npx drizzle-kit generate` must report no schema changes; if it writes a file, stop and rule.
- Rules catalog policy: every number a rule's statement or UI text states comes from its params;
  each rule cites its evidence; `why` ≤ 120 characters; required params listed in `REQUIRED` in
  `catalog.test.ts`; evidence equals the strongest non-context citation; verify every new
  citation with `curl -sI https://doi.org/<doi>` (expect a 302 to the publisher; publishers 403
  curl).
- Lose rate: 0.5% of bodyweight a week. Deficit kcal/day = weightLb × 0.5 ÷ 100 ×
  `nutrition.calibration.kcalPerLbChange` (3500) ÷ 7. At 150 lb that is 375 kcal/day.
- Lose protein: 2.0 g/kg bodyweight, kept inside `nutrition.protein`'s 1.6–2.2 g/kg.
- The energy-availability floor (`nutrition.energyAvailability`, 30 kcal/kg FFM + planned
  exercise kcal) stays last in `dayTargets` and always wins.
- No target weight or timeline (spec non-goal). The start weight is the existing
  `gainStartWeightLb` (else the first weigh-in since season start), relabelled in the UI only.
- Fixtures use made-up numbers.

## Review Focus

1. A lose target under the floor (light person, rest day or long training day): `kcal` is the
   floor and `floorApplied` is true; the weekly deficit simply shrinks. (Task 2 test.)
2. Her setup (fitness plan + lose) never reads the season calendar, so the placeholder race
   date can't put her in a taper week or a gain phase. (Task 3 test spies on `seasonCalendar`.)
3. The owner's setup (triathlon + gain or recomp): same targets, same reasons, same Progress
   card. (Existing suites, unchanged.)
4. Lose with no weigh-ins: the day asks for a weight (the existing `NEED.weight`), never for a
   gain start weight, and nothing throws. (Task 3 test.)
5. Progress on lose with no start weight and no weigh-in since season start: the card shows the
   rate (or "not enough weigh-ins"), no change-since-start number, and no goal line on the
   chart. (Task 4 test.)

---

### Task 1: The lose goal and its weekly target

**Files:**
- Modify: `src/db/schema.ts` (`nutritionSettings.bodyGoal` enum)
- Modify: `src/lib/nutrition/settings.ts` (type, zod enum, doc comment)
- Modify: `src/lib/engine/rules/catalog.ts` (citations, `LoseRateParams`, rule)
- Modify: `src/lib/engine/rules/catalog.test.ts` (`REQUIRED`)
- Modify: `src/lib/engine/energy.ts` (`WeeklyTargetInput`, `weeklyGainPct`, `weeklyCalorieTarget`)
- Test: `src/lib/engine/energy.test.ts`, `src/lib/nutrition/settings.test.ts`, `src/lib/nutrition/form.test.ts`

**Interfaces:**
- Produces: `type BodyGoal = "gain" | "recomp" | "lose"`, exported from
  `src/lib/nutrition/settings.ts`. `NutritionSettings.bodyGoal: BodyGoal`.
- Produces: `RULES["nutrition.loseRate"].params: { pctBodyweightPerWeek: 0.5, proteinGPerKg: 2.0 }`.
- Produces: `weeklyGainPct(...)` returns `-pctBodyweightPerWeek` (−0.5) for `bodyGoal: "lose"`,
  whatever the phase or remaining gain goal. Callers that test `> 0` (gain needs) are then
  false; callers that multiply by weight get a negative target rate.
- Produces: `weeklyCalorieTarget` for `bodyGoal: "lose"`: `kcal = tdee − deficit`,
  `surplusKcal = −deficit` (signed: negative means a deficit), `ruleIds:
  ["nutrition.loseRate", "nutrition.calibration"]`, phase and remaining goal ignored.
  `WeeklyTargetInput.bodyGoal?: BodyGoal`.

- [ ] **Step 1: Write the failing tests**

In `energy.test.ts`:

```ts
describe("lose goal", () => {
  const base = { tdee: 2100, weightLb: 150, gainPhase: false, phase: "base" as const, remainingGoalLb: 15, bodyGoal: "lose" as const };
  const L = RULES["nutrition.loseRate"].params;
  const deficit = (150 * L.pctBodyweightPerWeek * RULES["nutrition.calibration"].params.kcalPerLbChange) / 100 / 7;

  it("targets the burn estimate minus 0.5% of bodyweight a week", () => {
    expect(deficit).toBe(375);
    const r = weeklyCalorieTarget(base);
    expect(r.kcal).toBe(2100 - 375);
    expect(r.surplusKcal).toBe(-375);
    expect(r.ruleIds).toEqual(["nutrition.loseRate", "nutrition.calibration"]);
    expect(r.reasons[0].text).toBe("Lose: lose 0.5% of 150 lb a week × 3500 kcal/lb ÷ 7 = −375 kcal/day on 2100 kcal.");
  });

  it("ignores the phase and the gain goal", () => {
    for (const phase of ["base", "build", "peak", "taper", "race"] as const) {
      expect(weeklyCalorieTarget({ ...base, phase, gainPhase: phase === "base", remainingGoalLb: -3 }).kcal).toBe(1725);
    }
  });

  it("weeklyGainPct is the negative lose rate", () => {
    expect(weeklyGainPct({ gainPhase: true, phase: "build", remainingGoalLb: 10, bodyGoal: "lose" })).toBe(-L.pctBodyweightPerWeek);
  });
});
```

In `settings.test.ts`, a test that `updateNutritionSettings` stores and `getNutritionSettings`
reads back `bodyGoal: "lose"`. In `form.test.ts`, extend the existing `withGoal` case:
`expect(withGoal("lose")).toMatchObject({ ok: true, patch: { bodyGoal: "lose" } })`, and assert
`withGoal("cut")` is not ok.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/lib/engine/energy.test.ts src/lib/nutrition/settings.test.ts src/lib/nutrition/form.test.ts`
Expected: FAIL (`RULES["nutrition.loseRate"]` is undefined; zod rejects `"lose"`).

- [ ] **Step 3: Add the citations and the rule in `catalog.ts`**

Citations (both resolve via doi.org; verify with curl and note the 302s in the ledger):
- `HELMS_2014`: Helms ER, Aragon AA, Fitschen PJ, 2014, "Evidence-based recommendations for
  natural bodybuilding contest preparation: nutrition and supplementation", J Int Soc Sports
  Nutr 11:20, doi `10.1186/1550-2783-11-20`, evidence `expert`.
- `GARTHE_2011`: Garthe I, Raastad T, Refsnes PE, Koivisto A, Sundgot-Borgen J, 2011, "Effect of
  two different weight-loss rates on body composition and strength and power-related
  performance in elite athletes", Int J Sport Nutr Exerc Metab 21(2):97-104, doi
  `10.1123/ijsnem.21.2.97`, evidence `trial`, used as `ctx(GARTHE_2011)` (elite athletes, a
  different population).

Rule `nutrition.loseRate` (area `nutrition`, `evidence: "expert"`, citations `[HELMS_2014,
ctx(GARTHE_2011)]`, params `{ pctBodyweightPerWeek: 0.5, proteinGPerKg: 2.0 }`):
- statement: "With the lose goal, the calorie target is the burn estimate minus enough to lose
  about 0.5% of bodyweight a week, and protein rises to about 2.0 g per kg. The
  energy-availability floor still wins."
- why: "Slow loss with lifting and plenty of protein keeps muscle while the fat comes off."
- caveat: "Helms 2014 (a review for lean bodybuilders) suggests 0.5-1% of bodyweight a week and
  2.3-3.1 g protein per kg of lean mass; 2.0 g/kg of bodyweight is about that for most people.
  Garthe 2011 (elite athletes, context) kept more lean mass at the slower of two rates. 0.5% is
  the low end, chosen for a general-fitness goal."

Add `"nutrition.loseRate": ["pctBodyweightPerWeek", "proteinGPerKg"]` to `REQUIRED`.

- [ ] **Step 4: Widen the goal and implement the target**

- `schema.ts`: `enum: ["gain", "recomp", "lose"]`. `settings.ts`: export `BodyGoal`, use it in
  the type and `z.enum(["gain", "recomp", "lose"])`; doc comment adds `"lose": a deficit at
  nutrition.loseRate`.
- `energy.ts`: `bodyGoal?: BodyGoal` (import the type, or repeat the union); `weeklyGainPct`
  returns `-RULES["nutrition.loseRate"].params.pctBodyweightPerWeek` for lose before any other
  branch; `weeklyCalorieTarget` handles lose right after the recomp branch, with the reason text
  in the test (numbers via `r0`, the minus sign `−` U+2212). Update both doc comments.

- [ ] **Step 5: Run the tests and the schema check**

Run: `npx vitest run src/lib/engine src/lib/nutrition && DATABASE_URL="postgresql://x:y@127.0.0.1:1/none" npx drizzle-kit generate`
Expected: PASS; drizzle-kit prints "No schema changes, nothing to migrate".

- [ ] **Step 6: Commit**

```bash
git add src/db/schema.ts src/lib/nutrition/settings.ts src/lib/engine src/lib/nutrition/*.test.ts
git commit -m "feat(lose): a lose goal with a 0.5%-a-week deficit"
```

### Task 2: Protein for the lose goal, under the floor

**Files:**
- Modify: `src/lib/engine/energy.ts` (`DayTargetsInput`, `dayTargets` step 1)
- Test: `src/lib/engine/energy.test.ts`

**Interfaces:**
- Consumes: `BodyGoal`, `RULES["nutrition.loseRate"].params.proteinGPerKg` (Task 1).
- Produces: `DayTargetsInput.bodyGoal?: BodyGoal`. With `"lose"`, protein =
  `clamp(proteinGPerKg, minGPerKg, maxGPerKg) × weightKg` and its reason is
  `{ ruleId: "nutrition.loseRate", text: "Protein 2 g/kg on the lose goal × 70 kg = 140 g (never below 1.6 g/kg)." }`
  (same shape as today's protein reason). Omitted or other goals: unchanged.

- [ ] **Step 1: Write the failing tests**

Using the existing `dayTargets` test helpers in `energy.test.ts` (a 70 kg person, made up):
- "lose raises protein to 2.0 g/kg": `dayTargets({ ...input, bodyGoal: "lose" }).proteinG` is
  `140`; the same input without `bodyGoal` keeps `126` (1.8 × 70); the lose reason's ruleId is
  `nutrition.loseRate`.
- "the floor still wins on a lose day": a 55 kg person with no scan (FFM = 0.85 × 55 = 46.75 kg),
  `weeklyAvgKcal: 1200`, rest day (`dayEnduranceMin: 0`, all-zero week, `dayExerciseKcal: 0`),
  `bodyGoal: "lose"` → `floorApplied` true and `kcal` is `Math.ceil(30 × 46.75)` = 1403. With
  `dayExerciseKcal: 300` the floor is 1703.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/lib/engine/energy.test.ts`
Expected: FAIL on the protein values (126 instead of 140). The floor test may already pass:
keep it as a regression pin and note that in the ledger.

- [ ] **Step 3: Implement** the protein branch in `dayTargets` step 1. Nothing else in
  `dayTargets` changes; the floor stays last.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/lib/engine`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/engine/energy.ts src/lib/engine/energy.test.ts
git commit -m "feat(lose): more protein on the lose goal, floor unchanged"
```

### Task 3: Her day's targets from the lose goal

**Files:**
- Modify: `src/lib/nutrition/service.ts` (`getDayNutrition`)
- Test: `src/lib/nutrition/service-lose.test.ts` (new)

**Interfaces:**
- Consumes: Task 1's `weeklyCalorieTarget`/`weeklyGainPct` with `bodyGoal`, Task 2's
  `dayTargets({ bodyGoal })`, plan 3's `PlanSettings.planKind`.
- Produces (behavior): in `getDayNutrition`,
  - `seasonWeek` is `null` without calling `seasonCalendar` when `ps.planKind === "fitness"`;
  - when `ns.bodyGoal === "lose"`, the weekly target is always `weeklyCalorieTarget({ tdee,
    weightLb, gainPhase: seasonWeek?.gainPhase ?? false, phase: seasonWeek?.phase ?? "base",
    remainingGoalLb, bodyGoal: "lose" })`, never the "Outside the season calendar" fallback;
  - `dayTargets` gets `bodyGoal: ns.bodyGoal`;
  - `loadMin` (the kcal swing) also counts `incline_walk` and `stairmaster` rows; carbs
    (`enduranceMin`) stay swim/bike/run. The owner has no such rows, so his swing is unchanged.

- [ ] **Step 1: Write the failing tests** in `service-lose.test.ts`

Set up like `service.test.ts` (PGlite, same `beforeEach` table clears, made-up numbers), and
spy on `seasonCalendar` with `vi.mock("@/lib/engine/season", ...)` as
`src/lib/plan/service-fitness.test.ts` does. Settings: plan `planKind: "fitness"`, rest Thu+Sun,
season start the Monday of the test week; nutrition `bodyGoal: "lose"`, `refProfile:
"female_31_50"`. Seed `energyEstimates` for the test week `{ tdeeKcal: 2100, confidence: "low",
method: "initial" }` and seven daily weights of 150 lb before the test date.

- "her weekly target is the burn estimate minus the lose deficit":
  `energy.weeklyAvgKcal` is `1725`, `energy.surplusKcal` is `-375`, `energy.reasons` include a
  `nutrition.loseRate` reason, and `seasonCalendar` was not called.
- "her protein is 2.0 g/kg": `targets.proteinG` is `Math.round(2.0 × 150 × KG_PER_LB)` (use the
  module's `KG_PER_LB`).
- "a walk day swings kcal like a lift day": on her Monday (Upper A + 20 min incline walk) the
  day's kcal is higher than on her Thursday rest day, and the Monday swing is larger than with
  the walk row marked `skipped`.
- "no weigh-ins: asks for a weight, never a gain start": with no weights and no scan, `needs`
  contains `NEED.weight` and not `NEED.gainStart` or `NEED.gainWeight`; `targets` is null; no
  throw.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/lib/nutrition/service-lose.test.ts`
Expected: FAIL (`weeklyAvgKcal` is 2100 from the "outside the season calendar" fallback, or
`seasonCalendar` was called).

- [ ] **Step 3: Implement** the four changes listed under Produces.

- [ ] **Step 4: Run the nutrition and plan suites**

Run: `npx vitest run src/lib/nutrition src/lib/plan`
Expected: PASS, with `service.test.ts` unchanged.

- [ ] **Step 5: Commit**

```bash
git add src/lib/nutrition/service.ts src/lib/nutrition/service-lose.test.ts
git commit -m "feat(lose): her calorie and protein targets from the lose goal"
```

### Task 4: Progress and Settings for the lose goal

**Files:**
- Modify: `src/lib/progress/body.ts` (`BodyProgress.bodyGoal`, target rate, season read)
- Modify: `src/app/progress/page.tsx` (a `LoseCard`; no goal line on lose)
- Modify: `src/app/settings/nutrition/form.tsx` (`GOAL_OPTIONS`, start-weight copy)
- Test: `src/lib/progress/body.test.ts`

**Interfaces:**
- Consumes: `BodyGoal`, `weeklyGainPct` (Task 1), `PlanSettings.planKind`.
- Produces: `BodyProgress.bodyGoal: BodyGoal`. `targetRateLbPerWeek` on lose =
  `-pctBodyweightPerWeek × latestAvg ÷ 100`, whatever the season week; on a fitness plan
  `seasonCalendar` is not called. `gain.gainedLb` keeps its meaning (latest average − start;
  negative when she has lost).

- [ ] **Step 1: Write the failing tests** in `body.test.ts` (existing helpers, made-up weights)

- "lose: the target rate is minus 0.5% of the latest average": plan `planKind: "fitness"`,
  nutrition `bodyGoal: "lose"`, daily weights of 160 lb → `bodyGoal` `"lose"`,
  `targetRateLbPerWeek` `-0.8`, and `seasonCalendar` not called (spy as in Task 3).
- "lose without a start: no change-since-start, no crash": the only weigh-ins are before
  `seasonStart` and no start weight is set → `gain.startLb` and `gain.gainedLb` are null,
  `targetRateLbPerWeek` is still a number.
- The owner's gain and recomp tests stay as they are.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/lib/progress/body.test.ts`
Expected: FAIL (target rate 0 or `seasonCalendar` called).

- [ ] **Step 3: Implement**

- `body.ts`: skip `seasonCalendar` when `ps.planKind === "fitness"`; on lose, compute the pct
  with `weeklyGainPct({ gainPhase: false, phase: "base", remainingGoalLb: 0, bodyGoal: "lose" })`
  even with no season week.
- `page.tsx`: `body.bodyGoal === "lose"` renders `LoseCard`:
  - cap "Lose";
  - when `gain.gainedLb !== null`: `<BigNum unit="lb since start">{signed1(gain.gainedLb)}</BigNum>`;
  - the rate line as `GainCard`'s (`−0.6 lb/wk · target −0.8 lb/wk`, or "Not enough weigh-ins
    for a rate yet.");
  - when there's no start: "Weigh in to see your change since your start."
  `WeightSection` draws no goal line on lose (the goal is a gain target).
- `form.tsx`: add `{ value: "lose", label: "Lose", text: \`A small calorie deficit: lose about
  ${pct}% of your weight a week, with more protein to keep muscle. Never below the energy
  floor.\` }`, `pct` from `RULES["nutrition.loseRate"].params.pctBodyweightPerWeek`. The "Gain
  Goal" card's start-weight hint adds "Also the start for the Lose goal."

- [ ] **Step 4: Run tests, types, lint and the build**

Run: `npx vitest run && npx tsc --noEmit && npx eslint src && for i in 1 2; do DATABASE_URL="postgresql://build:check@127.0.0.1:1/none" npx next build > /tmp/b.log 2>&1 && { echo build ok; break; }; done`
Expected: all tests pass, no type errors, no new lint warnings, "build ok".

- [ ] **Step 5: Commit**

```bash
git add src/lib/progress src/app/progress/page.tsx src/app/settings/nutrition/form.tsx
git commit -m "feat(lose): Progress and Settings for the lose goal"
```

## Ship (after the final review; needs the owner's OK)

No migration. Squash the branch onto `main`, push, wait for the deploy, and confirm the owner's
Today, Fuel, Progress and Nutrition Settings pages still load (200 or the login redirect).

## Left for later plans

- Copy that still says "WHOOP" in burn-estimate reasons (`initialTdee`, exercise history) and on
  her screens: plan 5 (screen visibility), through `wearable.label`.
- Water and sweat targets for incline walks and Stairmaster (today swim/bike/run only).
- A target weight and timeline: a non-goal until she picks one.
- Age for Mifflin-St Jeor (decision 6): not added. Her first burn estimate comes from Oura's
  daily total calories (stored as `cycles.kcal`, 90 days backfilled), then a scan BMR; a birth
  year only matters if both are missing.
