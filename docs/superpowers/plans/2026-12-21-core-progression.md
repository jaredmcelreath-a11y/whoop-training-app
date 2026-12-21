# Core Progression Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The core block climbs three earned ladders (front, dead bug, side) instead of repeating Plank and Dead Bug.

**Architecture:** A pure module `src/lib/engine/core-ladder.ts` holds the ladders and picks each ladder's rung
from set history. `prescribe()` uses it when a week is generated. `todayPrescription()` re-picks it when a session
opens, the same way it already refreshes lift loads, so a step earned on Monday shows up on the next core day of the
same week.

**Tech Stack:** TypeScript, Vitest, Drizzle (PGlite in tests), Next.js 16 App Router.

**Spec:** `docs/superpowers/specs/2026-12-21-core-progression-design.md`

## Global Constraints

- 2 sets per exercise (`strength.template` params `core.sets`); the core block stays a single 10-minute session.
- Rep rungs use 8–12, hold rungs use 20–40 s (`strength.template` params `core.reps` / `core.holdSeconds`).
- Move up only when the last session of the current rung logged ≥ the planned sets, each ≥ the top of the range.
- No move up in a taper or recovery week. The rung holds there, and sets shrink as they do today.
- Rule text is honest: the rungs and thresholds are coaching practice (`evidence: "practice"`), not tested values.
- The owner's lifts, lower-leg block and the rest of the app behave exactly as before; existing tests pass unchanged
  except those asserting the old two-item core template.
- Ruling (spec correction): the fitness plan (her app) never schedules a core block, so this change does not affect
  her app. The spec line "Her app gets the same ladders" no longer applies and is corrected in Task 1.

## Review Focus

1. A rung logged with fewer sets than planned (e.g. 1 of 2 at 40 s): must not move up.
2. Two rungs of one ladder logged on the same day: the higher rung counts as current.
3. A session opened late (yesterday's workout logged today, `planRef` set): re-picks from history excluding the
   current session, like lifts.
4. The top rung at the top of its range: stays put, with the slow-tempo note, and never indexes past the ladder.
5. Old stored prescriptions (generated before this change, no `ladder` field) still render and log as before.

---

### Task 1: Ladders and rung picking

**Files:**
- Create: `src/lib/engine/core-ladder.ts`, `src/lib/engine/core-ladder.test.ts`
- Modify: `src/lib/engine/rules/catalog.ts` (new rule `core.progression`), `src/lib/log/exercise-catalog.ts` (new
  core exercises), spec line on her app

**Interfaces:**
- Produces:
  - `type CoreLadderId = "front" | "deadBug" | "side"`
  - `type CoreRung = { exercise: string; unit: "reps" | "seconds"; perSide: boolean }`. The range comes from the
    unit: reps → `core.reps`, seconds → `core.holdSeconds`.
  - `CORE_LADDERS: Record<CoreLadderId, CoreRung[]>` with exactly these names, in order:
    - front: `Plank` (seconds), `Long-Lever Plank` (seconds), `Plank Shoulder Tap` (reps, per side),
      `Body Saw` (reps)
    - deadBug: `Dead Bug` (reps), `Weighted Dead Bug` (reps), `Hollow Body Hold` (seconds)
    - side: `Side Plank` (seconds, per side), `Side Plank Leg Raise` (seconds, per side),
      `Side Plank Reach-Through` (reps, per side)
  - `HOLD_EXERCISES: ReadonlySet<string>`: every rung name whose unit is seconds.
  - `rungRange(r: CoreRung): [number, number]`
  - `pickRung(ladder: CoreLadderId, history: Map<string, { date: string; sets: { reps: number }[] } | null>, opts: { hold: boolean; sets: number }): { rung: CoreRung; index: number; movedUp: boolean }`

- [ ] **Step 1: Write the failing tests** in `core-ladder.test.ts`:
  - no history → rung 0, `movedUp: false`
  - `Plank` last logged with 2 sets at 40, 40 → `Long-Lever Plank`, `movedUp: true`
  - `Plank` 2 sets at 40, 35 → stays `Plank`
  - `Plank` 1 set at 40 with `sets: 2` → stays `Plank` (Review Focus 1)
  - `Plank` on 12-01 at the top, `Long-Lever Plank` on 12-08 at 25, 22 → current is `Long-Lever Plank`, not moved
  - `Long-Lever Plank` on 12-08, then `Plank` on 12-10 → current is `Plank` (stepping back down)
  - same date, both `Plank` and `Long-Lever Plank` → the higher rung counts (Review Focus 2)
  - `hold: true` with the top hit → stays, `movedUp: false`
  - top rung `Body Saw` at 12, 12 → stays `Body Saw`, index 3 (Review Focus 4)
  - `HOLD_EXERCISES` has exactly Plank, Long-Lever Plank, Hollow Body Hold, Side Plank, Side Plank Leg Raise
- [ ] **Step 2: Run** `npx vitest run src/lib/engine/core-ladder.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `core-ladder.ts`. Current rung = the ladder rung with the latest `date` in history (ties
  go to the higher index); none → 0. It moves up when not `hold`, it's not the last rung, `sets.length >= opts.sets`,
  and every rep is ≥ `rungRange(rung)[1]`.
- [ ] **Step 4: Add rule** `core.progression` (area `strength`, `evidence: "practice"`, `citations: []`, params
  `{}` typed `Record<string, never>`):
  - statement: "Core climbs three ladders of harder variations: front, dead bug and side. When every set of the
    last session hit the top of the range, the next session moves up a rung. Taper and recovery weeks hold the rung."
  - why: "Like the lifts, the trunk only keeps getting stronger when the work keeps getting harder; harder variations
    do that without longer sessions."
  - caveat: "Progressive overload is well supported for muscle in general; these rungs and the step-up threshold are
    coaching practice, not tested values."
  Add each new name to `exercise-catalog.ts` with `category: "core", pattern: null`. Change the spec's "Both apps"
  line to say the fitness plan has no core block, so her app is unaffected.
- [ ] **Step 5: Run** the test file and `npx vitest run src/lib/engine/rules`. Expected: PASS. Commit
  `feat(core): ladders and rung picking`.

### Task 2: Prescribe the ladders, at week generation and when a session opens

**Files:**
- Modify: `src/lib/engine/strength.ts` (TEMPLATES.core, `History`, `Prescription`, the core branch of `prescribe`),
  `src/lib/plan/service.ts` (`strengthHistory`, `todayPrescription`)
- Test: `src/lib/engine/strength.test.ts`, `src/lib/plan/service.test.ts`

**Interfaces:**
- Consumes: Task 1's `CORE_LADDERS`, `pickRung`, `rungRange`, `CoreLadderId`
- Produces:
  - `TemplateItem` gains `ladder?: CoreLadderId`; `TEMPLATES.core` is three items, `ladder: "front" | "deadBug" | "side"`,
    with `exercise` set to rung 0's name
  - `History = { date?: string; sets: { reps: number; weightLb: number | null }[] } | null`
  - `Prescription` gains `unit?: "seconds"` and `ladder?: CoreLadderId`
  - `corePrescription(ladder, history, opts: PrescribeOpts & { sets: number }): Prescription` (exported from
    `strength.ts`, used by both callers)

- [ ] **Step 1: Write failing tests.**
  - `strength.test.ts`: with history `Plank` 2×40 and `Dead Bug` 2×12, `prescribe(TEMPLATES.core, …)` gives, in
    order:
    - `Long-Lever Plank`, repRange [20, 40], `unit: "seconds"`
    - `Weighted Dead Bug`, [8, 12]
    - `Side Plank`, [20, 40], `unit: "seconds"`
    - each with 2 sets and `ruleIds` containing `"core.progression"`
  - Same history with `recoveryWeek: true`: `Plank` and `Dead Bug`, sets shrunk as today.
  - Update the existing assertions on the old two-item core template to the three-item version.
  - The top-rung note mentions slowing the tempo; a per-side rung's note says "each side".
  - `service.test.ts`: log a session with `Plank` 2×40 today, then call `todayPrescription` for a later core day
    → the front line is `Long-Lever Plank` even though the stored prescription said `Plank`. A stored prescription
    without `ladder` passes through unchanged (Review Focus 5). With `currentSessionId` set, that session's sets
    are ignored (Review Focus 3).
- [ ] **Step 2: Run** those tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `prescribe`'s core branch calls `corePrescription(it.ladder, history, { ...opts, sets })`, with `hold` =
    `opts.taper || opts.recoveryWeek`.
  - Notes:
    - same rung: "Hold 20–40 seconds; add time when it feels easy." or "8–12 slow reps; add reps when it feels easy."
    - moved up: "New step: <exercise>. Start at <low> and build to <high>."
    - top rung at the top: "Top step: slow every rep down rather than adding more."
    - "each side" is added for per-side rungs.
  - `strengthHistory` expands a `ladder` item to all of its rung names.
  - `todayPrescription` re-picks lines that have a `ladder`: `lastTime` for each rung name (excluding
    `currentSessionId`), and `hold` = the line's `ruleIds` include `"strength.taper"` or `"season.recoveryWeek"`.
    `ensureExercisesByName` must include the re-picked name.
- [ ] **Step 4: Run** the tests and the whole suite. Expected: PASS. Commit
  `feat(core): prescribe the earned ladders`.

### Task 3: Seconds, not reps, for holds

**Files:**
- Modify: `src/lib/log/strength-view.ts` (`targetLine`), `src/app/log/strength/[id]/page.tsx` (the set line)
- Test: `src/lib/log/strength-view.test.ts`

**Interfaces:**
- Consumes: `HOLD_EXERCISES` (Task 1), `Prescription.unit` (Task 2)
- Produces: `setUnitLabel(exercise: string): "sec" | "reps"` in `strength-view.ts`

- [ ] **Step 1: Write failing tests:**
  - `targetLine` for a `unit: "seconds"` prescription says "sec".
  - An old prescription whose note starts with "Hold" still says "sec".
  - `setUnitLabel("Side Plank") === "sec"` and `setUnitLabel("Dead Bug") === "reps"`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `targetLine` uses `p.unit === "seconds"` or the old note test. The session page's set
  line shows `{s.reps} {setUnitLabel(b.name)}`.
- [ ] **Step 4: Run** the suite and `next build`. Expected: PASS and build ok. Commit
  `feat(core): show holds in seconds`.
