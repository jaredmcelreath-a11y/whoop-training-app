# Plan 6: Her Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything needed to stand up her app: her copy names MyFitnessPal, a guarded
one-command setup seeds her database as a fitness plan with the lose goal, and a runbook walks
the owner through the steps only he can do (Oura app, Neon, Vercel, env vars).

**Architecture:** A `FOOD_APP` setting joins `appConfig()` (default Cronometer, so the owner's
app is unchanged) and every "Cronometer" on screen reads its label. A pure, PGlite-tested
`seedFitnessDeployment(db, …)` writes her settings rows; `scripts/setup-fitness.ts` runs it
against `DATABASE_URL` and refuses any database that looks like the owner's. The owner-run steps
live in `docs/second-deployment.md`.

**Tech Stack:** Next.js 16, TypeScript, Drizzle (PGlite in tests, Neon in prod), zod 4, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-17-second-app-oura-fitness-design.md` (§1, §8,
decisions 5, 6, 7, 8; anti-goals). Plans 1–5 are shipped.

## Global Constraints

- The owner's app does not change: `FOOD_APP` defaults to `cronometer`; existing tests pass
  unchanged except mechanical updates.
- Anti-goals: no data crosses deployments; no owner-specific values become her defaults (his
  race date `DEFAULT_RACE_DATE`, his "caution" joint status, his windows); no personal health
  data in the repo (fixtures use made-up numbers).
- Decision 5: her `plan_settings` stores race date = season start + 1 year, race goal null, run
  race null.
- Her week (spec §5): rest Thursday (`restDow: 3`) and Sunday (`secondRestDow: 6`).
- Secrets live only in Vercel env vars set by the owner. Scripts print counts and settings
  fields, never env values or connection strings.
- No migration in this plan. Every migration in the repo is applied to her database by the
  runbook, and from now on each migration goes to both databases before a ship (decision 8).
- Writes to a production database need the owner's OK each time; the setup script is run by
  the owner (or with his OK), never by an agent on its own.

## Review Focus

1. The setup script pointed at the owner's database by mistake: it refuses and writes nothing.
   (Task 2 test: a row with `plan_kind = 'triathlon'` and any planned session, or a WHOOP
   connection, makes it throw before any write.)
2. Running the setup twice (e.g. after a failed deploy): the second run changes nothing and
   errors on nothing. (Task 2 test.)
3. Her season starts on the Monday after setup, so her race placeholder is that Monday + 1 year,
   never the owner's 2027-10-17. (Task 2 test.)
4. A `FOOD_APP` typo in Vercel: the build fails with a readable message rather than showing
   "undefined". (Task 1 test, as `APP_ACCENT` does today.)
5. The owner's app still says "Cronometer" everywhere it does today, including the Shortcut
   guide page. (Task 1 test.)

---

### Task 1: Her food app and leftover copy

**Files:**
- Modify: `src/lib/app-config.ts` (`FOOD_APP`), `src/app/log-reminder.tsx`,
  `src/app/today-fuel.tsx`, `src/app/settings/nutrition/form.tsx`,
  `src/app/settings/nutrition/ingest-section.tsx`, `src/app/settings/nutrition/shortcut/page.tsx`,
  `docs/apple-health-shortcut.md`, `src/lib/nutrition/shortcut-guide.ts`, `src/app/log/page.tsx`,
  `src/app/plan/page.tsx`
- Test: `src/lib/app-config.test.ts`, `src/app/settings/nutrition/form.test.ts` (new)

**Interfaces:**
- Produces: `AppConfig` gains `foodApp: "cronometer" | "myfitnesspal"` (env `FOOD_APP`, default
  `"cronometer"`), and `foodAppLabel(id): "Cronometer" | "MyFitnessPal"` in `app-config.ts`.
- Produces: `export function waterOptions(foodLabel: string)` in `form.tsx` replaces the
  `WATER_OPTIONS` constant; its texts put the label where "Cronometer" is today (the stored
  `waterSource` value stays `"cronometer"`; only text changes).

- [ ] **Step 1: Write the failing tests**

`app-config.test.ts`:
- "defaults to Cronometer": `appConfig({}).foodApp` is `"cronometer"`.
- "reads MyFitnessPal": `appConfig({ FOOD_APP: "myfitnesspal" }).foodApp` is `"myfitnesspal"`;
  `foodAppLabel("myfitnesspal")` is `"MyFitnessPal"`.
- "a typo fails with the variable's name": `appConfig({ FOOD_APP: "mfp" })` throws matching
  `/FOOD_APP/`.

`form.test.ts` (new): `waterOptions("MyFitnessPal")` has the label "Count water from
MyFitnessPal" and no text containing "Cronometer"; `waterOptions("Cronometer")` equals today's
three options exactly (labels and texts copied from the current `WATER_OPTIONS`).

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/lib/app-config.test.ts src/app/settings/nutrition/form.test.ts`
Expected: FAIL (`foodApp` undefined; `waterOptions` not exported).

- [ ] **Step 3: Implement**

- Config and label as above; each on-screen "Cronometer" (Today's Still to Log hint, Today's
  water line, the nutrition form, the ingest section) reads
  `foodAppLabel(appConfig().foodApp)`. The form takes it as a `foodLabel` prop from its page.
- Shortcut guide: add a "Part 1 (MyFitnessPal)" section to `docs/apple-health-shortcut.md`
  after the Cronometer one: in MyFitnessPal, Settings → Sharing & Privacy → Apple Health
  (wording as the app shows it, to be confirmed on her phone in Task 3), allow Nutrition and
  Water to write, then confirm an entry in Health → Browse → Nutrition. Regenerate `GUIDE_MD`
  (the existing test asserts it equals the doc). The guide page shows only the Part 1 for this
  deployment's food app: `parseGuide` blocks between the two Part 1 headings are filtered by
  heading text.
- Log hub: on a fitness plan the cardio link reads "Cardio" instead of "Swim / Bike / Run"
  (load plan settings; `visibility(...).raceSettings` false → "Cardio").
- Plan empty week: on fitness, "No sessions planned this week. Your plan starts
  ${dayHeading(seasonStart)}." when the week is before her start; otherwise the existing text.

- [ ] **Step 4: Run tests**

Run: `npx vitest run src/lib src/app && npx tsc --noEmit`
Expected: PASS; `shortcut-guide.test.ts` passes with the regenerated constant.

- [ ] **Step 5: Commit**

```bash
git add src docs/apple-health-shortcut.md
git commit -m "feat(her-app): MyFitnessPal in her copy, Cardio and plan-start text"
```

### Task 2: One-command setup for her database

**Files:**
- Create: `src/lib/setup/fitness-seed.ts`, `src/lib/setup/fitness-seed.test.ts`,
  `scripts/setup-fitness.ts`
- Modify: `package.json` (script `"setup:fitness": "tsx scripts/setup-fitness.ts"`)

**Interfaces:**
- Produces:
  ```ts
  export type FitnessSeedInput = { now: Date; tz: string; refProfile: "female_19_30" | "female_31_50" };
  export type FitnessSeedResult = { seasonStart: string; raceDate: string; created: number };
  /** Throws OwnerDatabaseError (writes nothing) if the database looks like a triathlon deployment. */
  export async function seedFitnessDeployment(db: Db, i: FitnessSeedInput): Promise<FitnessSeedResult>;
  export class OwnerDatabaseError extends Error {}
  ```
  - Guard, before any write: throw `OwnerDatabaseError` if a `whoop_connection` row exists, or a
    `plan_settings` row has `plan_kind = 'triathlon'` and any `planned_sessions` row or any
    `strength_sessions` row exists. A fresh database (no rows) passes.
  - Writes (via `getPlanSettings`/`updatePlanSettings`, `getNutritionSettings`/
    `updateNutritionSettings`): `planKind: "fitness"`, `restDow: 3`, `secondRestDow: 6`,
    `raceDate: addDays(seasonStart, 364)` (52 weeks, so still a Monday),
    `goalSec: null`, `runRaceDate: null`, `runRaceGoalSecPerMi: null`, `jointStatus:
    "unrestricted"`; nutrition `bodyGoal: "lose"`, `refProfile`. Then
    `regenerateFuture(db, seasonStart, now, tz)`; `created` is its count.
  - Setting `planKind` happens with a direct row update (it is not in the settings form), before
    the patch, so the fitness validation applies.
- Produces: `scripts/setup-fitness.ts --profile female_31_50` loads env with `loadEnvConfig`,
  requires `WEARABLE=oura` in that env (else exits 1: "This env is not an Oura deployment"),
  calls the seed, and prints only `{ seasonStart, raceDate, created }` or the guard's message.

- [ ] **Step 1: Write the failing tests** (`fitness-seed.test.ts`, PGlite, NOW = a made-up
  Wednesday, TZ `America/Chicago`)

- "seeds a fresh database as her fitness plan": result `seasonStart` is the next Monday,
  `raceDate` is `seasonStart` + 364 days; plan settings have `planKind "fitness"`, rest 3 and 6,
  `goalSec null`, `runRaceDate null`, `jointStatus "unrestricted"`; nutrition `bodyGoal "lose"`,
  the given `refProfile`; `created > 0` and her first week has a Lower session on Wednesday and
  no session on Thursday (`restDow` 3).
- "never uses the owner's race date": `raceDate` is not `DEFAULT_RACE_DATE`.
- "running twice changes nothing": a second call returns the same `seasonStart` and `raceDate`,
  and the planned-session count is unchanged.
- "refuses the owner's database": a triathlon row plus one planned session → rejects with
  `OwnerDatabaseError`, and `plan_settings.plan_kind` is still `"triathlon"`; a `whoop_connection`
  row alone → rejects too.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/lib/setup/fitness-seed.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement** the module and the script. The guard's "running twice" case: a
  `plan_settings` row with `plan_kind = 'fitness'` passes the guard (it is hers).

- [ ] **Step 4: Run tests**

Run: `npx vitest run src/lib/setup && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/setup scripts/setup-fitness.ts package.json
git commit -m "feat(her-app): guarded one-command setup for her database"
```

### Task 3: The owner's runbook

**Files:**
- Create: `docs/second-deployment.md`

No code; no test. The doc is checked by reading it against spec §8 and `src/lib/env.ts`.

- [ ] **Step 1: Write the runbook**, in this order, each step with what to click or run and
  what "done" looks like:
  1. **Her Oura app** (she or the owner, on cloud.ouraring.com → API applications): redirect
     URI `https://<her-app>/auth/oura/callback`, scopes `daily heartrate workout personal`.
     She never sends her keys; the owner pastes them into Vercel himself.
  2. **Neon:** a new project (not a branch of his), copy its pooled connection string into a
     local `.env.her.local` (gitignored by the existing `.env.*` rule).
  3. **Vercel:** a new project from the same repo, branch `main`; env vars, all new values:
     `WEARABLE=oura`, `APP_NAME`, `APP_ACCENT` (#rrggbb), `FOOD_APP=myfitnesspal`,
     `OURA_CLIENT_ID/SECRET/REDIRECT_URI`, `APP_PASSWORD_HASH` (from `node
     scripts/hash-password.mjs`, her password typed by her), `SESSION_SECRET` and
     `INGEST_TOKEN` (`openssl rand -hex 32`), `TOKEN_ENC_KEY` (`openssl rand -base64 32`: 32 bytes, as `env.ts` requires),
     `CRON_SECRET`, `DATABASE_URL`, `OWNER_TZ`. The same vars go into `.env.her.local`.
  4. **Database:** `npx tsx --env-file=.env.her.local scripts/migrate.ts`, then
     `npx tsx --env-file=.env.her.local scripts/setup-fitness.ts --profile <her bracket>`.
  5. **Deploy and sign in:** redeploy her project; she signs in, opens Settings → Connect Oura.
  6. **Food:** she sets MyFitnessPal to write to Apple Health and builds the Shortcut from her
     app's Settings → Nutrition → Shortcut guide, with her own ingest token.
  7. **Body scan:** she adds one when she can (without it the lose deficit is mostly cut by the
     safety floor; plan 4).
  8. **From now on:** every migration is applied to both databases before a push to `main`;
     both projects deploy from the same push.

- [ ] **Step 2: Check it**: every env var `parseEnv` requires for `WEARABLE=oura` appears in
  step 3 (`grep -o "[A-Z_]\{6,\}" src/lib/env.ts | sort -u`), and no value, URL or name of
  either person's real accounts appears in the doc.

- [ ] **Step 3: Commit**

```bash
git add docs/second-deployment.md
git commit -m "docs: runbook for the second deployment"
```

## Ship (after the final review; needs the owner's OK)

No migration. Squash onto `main` and push; the owner's app redeploys and must look unchanged
(still "Cronometer", "Swim / Bike / Run"). Her app does not exist until the owner runs the
runbook.

## After her first week (not in this plan's build; needs her data and the owner's OK)

- Read-only, with the owner's OK: list the distinct Oura workout activity names in her database
  (names and counts only) and update `PLAN_SPORTS` in `src/lib/log/link-whoop.ts` if Stairmaster
  or Pilates arrive under other names (spec decision 7; plan 3 left them unverified).
- A visual check of her screens once she has signed in (the owner shares screenshots or signs in
  himself); fix what plan 5 missed.
