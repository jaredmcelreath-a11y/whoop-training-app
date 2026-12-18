# Second deployment: Oura, MyFitnessPal and a general-fitness plan

Status: draft for the owner's approval.

## Intent

The app today is a single-person, WHOOP-connected triathlon trainer. A second person wants the
same kind of app: it tells her what to do each day, adapts to how recovered she is, sets calorie
targets and tracks progress. Her setup differs in three ways:

- **Wearable:** an Oura ring instead of WHOOP.
- **Food:** MyFitnessPal instead of Cronometer. It reaches Apple Health, so the existing Apple
  Health shortcut and `/api/ingest/health` carry it unchanged.
- **Goal:** no race. She wants to work out regularly and lose some weight.

The why: one codebase serving both people, so fixes and improvements reach both, while each
person's data, login and settings stay completely separate.

## Goals

1. A second deployment (its own Vercel project, Neon database and env vars) built from the same
   repo and branch (`main`).
2. Oura as a second wearable behind one wearable layer; WHOOP keeps working exactly as now.
3. A "fitness" plan kind: a fixed weekly pattern, placed by the app, adapted daily to readiness.
4. A "lose" body goal for nutrition.
5. Per-deployment name and accent color.

## Non-goals

- Multi-user in one deployment. Each deployment stays single-person (one password, one settings
  row).
- A target weight or weight-loss timeline for now. She'll add one later; the design leaves room.
- Reading MyFitnessPal directly. It has no public API; Apple Health is the route.
- Google Health Connect / Android.
- New features for the owner's app. Anything added for her must be invisible in his unless his
  settings turn it on.

## Anti-goals (a failure even if it works)

- **The owner's app changes behavior.** Every existing test must pass unchanged at every step,
  except tests that only move with a refactor (renamed imports, moved files).
- **Data crosses deployments.** No shared database, tokens or keys.
- **Owner-specific values leak into hers,** e.g. his heart-rate zones, paces, weights or lifting
  history as defaults.
- **Personal health data lands in the public repo.** Fixtures use made-up numbers.

## Constraints

- Next.js 16 (App Router, cacheComponents). Read `node_modules/next/dist/docs/` before Next code.
- Drizzle + Neon in prod, PGlite in tests. Migrations must be additive and safe on the owner's
  live database (new nullable columns or columns with defaults; no data rewrites of his rows).
- The rules catalog policy holds: every number a rule states comes from its params, each rule
  cites its evidence, `why` ≤ 120 characters, required params listed in `catalog.test.ts`.
- Secrets live only in Vercel env vars, set by the owner. Tokens are encrypted with
  `TOKEN_ENC_KEY` as WHOOP's are.
- No per-use paid services.

## Approaches considered

**How the two apps relate**
- *Chosen: one repo, two deployments, behavior driven by per-deployment config.* Shared fixes;
  separate data; tests guard the owner's app.
- Copy the project: no risk to his app, but the two drift and every fix is done twice.
- One deployment with accounts: every table and query would need a user key; large rewrite and a
  new class of privacy bug.

**How Oura data gets in**
- *Chosen: translate Oura into the existing tables* (`cycles`, `recoveries`, `sleeps`,
  `workouts`). Readiness, calorie estimation, Today and completion matching then work unchanged.
- A new wearable-neutral schema: cleaner names, but migrates the owner's data and touches nearly
  every reader, for little gain.

**How her week is planned**
- *Chosen: a second, simpler week builder* for `planKind = "fitness"`, sharing the strength
  engine, `adapt()`, readiness and the plan service's storage and completion logic.
- Generalizing the triathlon `buildWeek`: entangles phases, race dates and sport-minute splits
  with a plan that has none of them; riskier for both.

The owner chose the first option in each.

## Design

### 1. Deployment config

New env vars, all optional with defaults that reproduce today's app:

| Var | Values | Default |
|---|---|---|
| `WEARABLE` | `whoop` \| `oura` | `whoop` |
| `APP_NAME` | display name | `Seventy3` |
| `APP_ACCENT` | CSS color for `--accent` | current accent |

- `WHOOP_CLIENT_ID/SECRET/REDIRECT_URI` become required only when `WEARABLE=whoop`.
  `OURA_CLIENT_ID/SECRET/REDIRECT_URI` are required only when `WEARABLE=oura`. `parseEnv`
  enforces this.
- `APP_NAME` replaces the hard-coded "Seventy3" in `layout.tsx`, `manifest.ts` and the login page
  (`pwa-metadata.test.ts` keeps passing with the default). Icons stay shared for now.
- `APP_ACCENT` overrides `--accent` at the root layout.

### 2. Wearable layer

Move WHOOP-specific code behind an interface; the rest of the app imports only the interface.

```ts
interface Wearable {
  id: "whoop" | "oura";
  label: string;                         // "WHOOP" | "Oura"
  recoveryLabel: string;                 // "Recovery" | "Readiness"
  hasStrain: boolean;                    // false for Oura
  connectUrl(): string;                  // OAuth start
  handleCallback(code: string): Promise<void>;
  disconnect(): Promise<void>;
  connectionStatus(): Promise<"connected" | "needs_reconnect" | "none">;
  sync(opts: { since?: Date }): Promise<void>; // writes cycles/recoveries/sleeps/workouts
}
```

- Step one is a pure refactor: the WHOOP implementation is today's `src/lib/whoop/*` behind this
  interface, with no behavior change. It ships on its own, before any Oura code.
- Routes that are WHOOP-named (`/api/whoop/*`, `whoop-actions.ts`, `whoop-sync.tsx`, the Today
  banner) call the active wearable. Keep the existing WHOOP URLs working (the WHOOP developer app
  has its redirect URI registered); Oura gets its own `/auth/oura/callback` (mirroring WHOOP's).
- The connection row: add an `oura_connection` table shaped like `whoop_connection` (single row,
  encrypted tokens). Simpler than generalizing the WHOOP table and leaves his row untouched.
- UI labels read `recoveryLabel` and `hasStrain`; with Oura, the Strain ring and strain target
  are hidden and Today shows readiness, sleep and activity calories.

### 3. Oura → existing tables

Oura API v2 (`/v2/usercollection/...`), OAuth2 with scopes `daily`, `heartrate`, `workout`,
`personal`. **The builder must verify exact field names against Oura's current API reference**;
the published OpenAPI file was not reachable when this was written. Expected mapping:

| Oura | App table.column | Notes |
|---|---|---|
| daily_readiness.score | recoveries.recovery_score | 0–100, different scale (see §4) |
| sleep (long_sleep period) average HRV | recoveries.hrv_rmssd_ms | Oura reports rMSSD |
| sleep lowest or average heart rate | recoveries.rhr | pick one and say so in the rule |
| readiness temperature deviation | recoveries.skin_temp_c | deviation, not absolute; may leave null |
| sleep period start/end, stage durations | sleeps.* | stages: deep→sws, rem, light, awake |
| daily_activity total calories | cycles.kcal | feeds `nutrition.initialTdee` |
| workout start/end, activity, calories | workouts.* | no strain, no HR zones |

- **IDs:** `cycles.id` and `recoveries.cycle_id` are bigint (WHOOP's numeric ids). Oura is
  day-based: derive the cycle id from the local day as `YYYYMMDD` (e.g. 20261217). Deterministic,
  so re-syncs upsert. Sleep and workout ids are Oura's string ids.
- `score_state` is `"SCORED"` when Oura returns a score, else `"PENDING_SCORE"`, matching what
  readiness already checks.
- Raw payloads go into `whoop_raw` under a resource name prefixed `oura_` (widen its enum), or a
  parallel `oura_raw` table; builder's call.
- Sync: the existing daily cron and the sync-on-open in Today call `wearable.sync()`. Oura
  webhooks are optional; polling on open plus the cron is enough.

### 4. Readiness with Oura

- `recovery.color` thresholds are WHOOP's (green ≥ 67, yellow ≥ 34). Oura's readiness scale reads
  85+ optimal, 70–84 good, below 70 "pay attention". Add a rule `recovery.colorOura` with its own
  params and citation (Oura's published guidance, evidence "practice"); `readiness.ts` picks the
  rule by wearable.
- **Proposed Oura thresholds (builder's call within this range, to confirm with the owner):**
  green ≥ 70, yellow ≥ 60, red below.
- HRV and RHR trend rules work unchanged; they use her own baseline.
- Sleep debt: WHOOP supplies sleep need; Oura doesn't. With Oura, `sleepDebtMin3d` is null and
  the sleep-debt rule doesn't fire, unless a cited fixed need (e.g. 7 h minimum) is added; builder
  may leave it null.

### 5. Fitness plan

`plan_settings` gets `plan_kind text not null default 'triathlon'` (`'triathlon' | 'fitness'`).
Her row is `'fitness'`. Race columns stay `not null` in the schema; her row stores placeholder
values that nothing reads when the kind is fitness. The triathlon path is untouched.

**Session kinds:** add `pilates`, `incline_walk`, `stairmaster` to `planned_sessions.kind` (and
`DraftKind` / `SessionKind`), and `incline_walk`, `stairmaster` to `cardio_entries.kind`
(Pilates is logged by checking it off, or matched from a wearable workout). Incline walk reuses
`incline_pct`.

**Weekly pattern** (defaults; rest days from `rest_dow` / `second_rest_dow`):

| Slot | Session | Default length |
|---|---|---|
| Lift 1 | Upper A, then incline walk | lift + 20 min |
| Lift 2 | Lower | lift |
| Lift 3 | Upper B, then incline walk | lift + 20 min |
| Cardio | Stairmaster | 25 min |
| Pilates | Pilates | 50 min |

With rest on Thursday and Sunday, the expected placement is:
Mon Upper A + walk · Tue Pilates · Wed Lower · Thu rest · Fri Upper B + walk · Sat Stairmaster ·
Sun rest. (The owner chose this on 2026-12-18 over an earlier table that put the Stairmaster on
Tuesday, the day before Lower, which rule 2 below forbids when Saturday is free.)

**Placement rules** (new pure function `buildFitnessWeek`, its own test file):
1. Lifts on three non-rest days, as evenly spaced as the rest days allow; Lower in the middle.
2. Stairmaster not on the day before or after Lower when another day is free.
3. Pilates on a remaining day; it may sit next to any session.
4. If fewer than five training days, drop Stairmaster first, then Pilates, never a lift.
5. Swapping or moving a session re-plans the rest of the week through the existing
   `regenerateFuture`.

**Cardio stays steady.** Minutes come from a new rule `fitness.cardio` (params: walk minutes,
Stairmaster minutes, a max step of a few minutes, and the condition for a step, e.g. ≥ 90% of
cardio completed over the last 6 weeks, at most one step per 6 weeks, with a ceiling). Default:
no growth until the condition is met.

**Strength:** the same templates (`upperA`, `lower`, `upperB`) and `prescribe()`, with loads from
her own logged sets. No recovery-week or taper logic (there are no phases); treat every week as a
normal week.

**Adaptation:** `adapt()` applies unchanged. New kinds need entries: incline walk and Stairmaster
behave like easy cardio (shortened on red, full on yellow); Pilates stays on every color except
a pain hold.

**Pain tracking:** her default is `painMonitoring = false`; she can turn it on.

### 6. Nutrition: the "lose" goal

- `nutrition_settings.body_goal` enum gains `'lose'`.
- New rule `nutrition.loseRate`: params `{ pctBodyweightPerWeek: 0.5 }`, cited (e.g. Helms 2014
  on rates of loss that preserve lean mass while lifting). Weekly target =
  burn estimate − (weight × pct × kcal per lb ÷ 100 ÷ 7).
- The existing `nutrition.energyAvailability` floor (30 kcal/kg FFM) still caps the deficit, so
  a target never goes below the floor on training days.
- Protein: keep the existing protein rule; in a deficit, research supports the upper end
  (Helms 2014). The builder may add a `lose`-specific protein param in the same rule.
- No target weight yet; Progress shows the weight trend against the target rate, like Gain does.
- Her `refProfile` is set to the female profile for her age, which already drives micronutrient
  references.

### 7. Screens in her app

- **Today:** readiness ring (labelled "Readiness"), sleep, HRV and resting HR chips, weight chip;
  no Strain ring and no Projected Finish. Still to Log card, training and fuel as now.
- **Plan:** her week. Season page, race projection, half-marathon and swim tools are hidden when
  `planKind = 'fitness'`.
- **Log:** weight, lifts, cardio (incline walk, Stairmaster, plus the existing kinds), scans.
- **Progress:** weight trend vs. lose rate, lifts, scans. Race and pace charts hidden.
- **Settings:** her own; WHOOP sections become "Oura" via `wearable.label`.

### 8. Setup for the second deployment (owner does these steps)

1. She creates an Oura API application; redirect URI = `https://<her-app>/auth/oura/callback`.
2. Owner creates a Neon database and a Vercel project from the same repo, branch `main`.
3. Owner sets env vars: `WEARABLE=oura`, `APP_NAME`, `APP_ACCENT`, `OURA_*`, a new
   `APP_PASSWORD_HASH`, `SESSION_SECRET`, `TOKEN_ENC_KEY`, `CRON_SECRET`, `INGEST_TOKEN`,
   `DATABASE_URL`, `OWNER_TZ`. All new values, none copied from his deployment.
4. Run migrations against her database; seed her settings rows with `plan_kind = 'fitness'`,
   `body_goal = 'lose'`, rest days Thursday and Sunday.
5. She installs the Apple Health shortcut pointed at her app with her `INGEST_TOKEN`.

## Order of work

1. Wearable layer refactor, WHOOP only. Ships alone; the owner's app is unchanged.
2. Config (`WEARABLE`, `APP_NAME`, `APP_ACCENT`, conditional env).
3. Oura connection and sync into existing tables; readiness thresholds by wearable.
4. Fitness plan kind and builder; new session and cardio kinds.
5. Lose goal.
6. Screen visibility by plan kind and wearable.
7. Her deployment (owner-run steps, with guidance).

Each step keeps every existing test green and ships only with the owner's OK.

## Decisions from review (the designer's calls; the owner may overrule)

1. **Lift plus walk = two rows.** Upper A and the incline walk are two `planned_sessions` rows on
   the same day (two slots), like the owner's lift-plus-cardio days. Each completes on its own
   (lift log vs. cardio entry or wearable workout) and `adapt()` treats each by its kind.
2. **Signatures may change; behavior may not.** Adding a wearable or plan-kind argument to
   `readiness.ts`, `adapt()`, view code and the like is fine, as long as the default reproduces
   today's behavior and existing tests pass with at most mechanical updates (imports, an added
   default argument). Any test whose expected values would change is a red flag: stop and rule.
3. **Sync and backfill stay per wearable.** `sync({ since })` is the interface; cursors and
   backfill live inside each implementation. WHOOP's stays as is. Oura backfills **90 days** on
   first connect (enough for the HRV baseline and `nutrition.initialTdee`'s 14-day window), then
   syncs from the latest stored day minus 2 days (Oura revises recent days). No Oura webhooks:
   the daily cron and sync-on-open are enough. `webhook_events` stays WHOOP-only.
4. **An Oura "cycle" is a calendar day in `OWNER_TZ`.** `cycles.start` = local midnight,
   `end` = next local midnight (null for today), `timezone_offset` from `OWNER_TZ` on that day.
   The day's recovery links to the day's main sleep (Oura `long_sleep`, the one ending that
   morning); naps go into `sleeps` with `nap = true`. A day with readiness but no stored sleep
   uses a synthetic sleep id `oura-none-YYYYMMDD` (the column is not null).
5. **Race placeholders and reads.** Her `plan_settings` row stores race date = season start + 1
   year, race goal null, run race null. Every triathlon-only read (season calendar, projection,
   half-marathon focus, strain ratio) is reached only through code paths gated by
   `planKind === 'triathlon'`; the fitness path never calls them. A test asserts the fitness week
   builds without touching the season calendar.
6. **Burn estimate for "lose".** Same chain as now: `nutrition.initialTdee` from Oura's daily
   total calories (≥ 7 of the last 14 days), else scan BMR × 1.7, else Mifflin-St Jeor × 1.7
   (her profile supplies height, weight, sex; add birth year to her settings if needed for age).
   Then weekly calibration. 0.5% a week is the default until she picks a goal.
7. **Oura workout matching.** Map Oura activity types to plan kinds (walking with incline or
   "walking" → incline_walk; stair-related types → stairmaster; pilates → pilates; strength
   types → lifts). Unmapped activities fall back to the existing "unmatched, ask" flow.
8. **Migrations.** Each migration is additive and runs on both databases. Before each ship the
   migration is applied to both production databases (owner's OK each time), then the deploy
   goes out; both Vercel projects deploy from `main` on the same push.

## Left to the builder

- Exact Oura field names and endpoints (verify against the live reference).
- Raw-payload storage choice (§3).
- Oura readiness thresholds within the proposed range (§4), confirmed with the owner.
- Internal shape of `buildFitnessWeek`, as long as the placement rules and expected week hold.
- Whether sleep debt gets a cited fixed need under Oura.
