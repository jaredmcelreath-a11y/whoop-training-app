# Plan 2: Oura connection — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A deployment with `WEARABLE=oura` connects to Oura, syncs readiness, sleep, HRV, resting HR, daily calories and workouts into the existing tables, and colors readiness on Oura's scale. The owner's WHOOP app is unchanged.

**Architecture:** `src/lib/oura/` mirrors `src/lib/whoop/` (oauth, connection, tokens, client, normalize, sync) and `src/lib/wearable/oura.ts` puts it behind the `Wearable` interface from plan 1. Oura is day-based, so each local day becomes one `cycles` row (id `YYYYMMDD`) with its readiness in `recoveries` and its main sleep linked. Readiness color thresholds become per wearable through a new rule `recovery.colorOura`.

**Tech Stack:** Next.js 16 App Router, TypeScript, zod 4, Drizzle (PGlite in tests, Neon in prod), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-17-second-app-oura-fitness-design.md` (§2, §3, §4; "Decisions from review" 3, 4). Plan 1 shipped the wearable layer (`src/lib/wearable/`, `appConfig()`, `whoopEnv()`).

## Global Constraints

- The owner's app must not change behavior. Existing tests pass with at most mechanical edits; a changed expected value means stop and rule.
- Oura API (checked against Oura's sandbox on 2026-12-18): base `https://api.ouraring.com`, authorize `https://cloud.ouraring.com/oauth/authorize`, token `https://api.ouraring.com/oauth/token` (`grant_type` `authorization_code` or `refresh_token`, form-encoded, `client_id` + `client_secret` in the body). Scopes requested: `daily heartrate workout personal`. Collections: `GET /v2/usercollection/{daily_readiness,daily_sleep,sleep,daily_activity,workout}?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD`, response `{ data: [...], next_token: string | null }` (pass `next_token` back as a query param). `GET /v2/usercollection/personal_info` returns one object.
- **Oura refresh tokens are single-use:** every refresh response's `refresh_token` must be stored before the new access token is used. Access tokens last about 30 days.
- Fields used (sandbox-confirmed): daily_readiness `{id, day, score, temperature_deviation}`; daily_sleep `{id, day, score}`; sleep `{id, day, type, bedtime_start, bedtime_end, total_sleep_duration, light_sleep_duration, deep_sleep_duration, rem_sleep_duration, awake_time, efficiency, average_breath, average_hrv, lowest_heart_rate}` (durations in seconds; `type` is `long_sleep`, `sleep`, `late_nap` or `rest`); daily_activity `{id, day, total_calories}`; workout `{id, activity, calories, day, distance, start_datetime, end_datetime, intensity, label, source}`; personal_info `{weight (kg), height (m), biological_sex, age}`.
- Backfill 90 days on first connect; afterwards sync from 2 days before the last sync's day through today (Oura revises recent days). No Oura webhooks.
- Oura readiness colors: green ≥ 70, yellow ≥ 60, red below (designer's proposal, to confirm with the owner before shipping). WHOOP keeps 67/34.
- One migration (0023), additive: a new `oura_connection` table. Apply to prod only with the owner's OK at ship time.
- Test fixtures use made-up numbers only; no real health data in the repo.
- Shell, build check, branch, commit author and message trailer: as in plan 1 (`docs/superpowers/plans/2026-12-17-plan-1-wearable-layer-and-app-config.md`, Global Constraints). Branch: `oura-connection`.

## Review Focus

1. **A day with readiness but no stored main sleep** (ring not worn overnight, or the sleep arrives later) gets a recovery row with sleep id `oura-none-YYYYMMDD`, and a later sync with the sleep replaces it without a duplicate. → Task 3 test.
2. **Daylight-saving days** (2026-11-01 in America/Chicago): the cycle's start/end are local midnights and its offset is that day's. → Task 3 test.
3. **A refresh that fails after the refresh token was spent** (Oura returns 400/401): the connection goes to `needs_reconnect` and the UI asks to reconnect; it never loops. → Task 2 test.
4. **An Oura deployment hitting a WHOOP route** (`/api/whoop/connect`, `/auth/whoop/callback`, `/api/webhooks/whoop`) returns 404, not a 500 from missing WHOOP keys. → Task 5 test.
5. **Owner's colors unchanged:** WHOOP 67 → green, 66 → yellow, 33 → red, both in `readiness()` and `recoveryBand()`. → Task 6 test.

## File Structure

- Modify `src/db/schema.ts` (+ `drizzle/0023_*.sql`): `ouraConnection` table; widen `whoopRaw.resource` (TS enum only, the column is plain text) with `oura_readiness`, `oura_daily_sleep`, `oura_sleep`, `oura_activity`, `oura_workout`.
- Modify `src/lib/env.ts`: `ouraEnv()`.
- Create `src/lib/oura/oauth.ts`, `connection.ts`, `tokens.ts`, `client.ts`, `normalize.ts`, `sync.ts`, `ensure-fresh.ts` (+ tests).
- Create `src/lib/wearable/oura.ts`; modify `src/lib/wearable/index.ts`.
- Create `src/app/api/oura/connect/route.ts`, `src/app/auth/oura/callback/route.ts`; modify `src/proxy.ts` (`PUBLIC_PATHS`), the three WHOOP routes (404 off-WHOOP).
- Modify `src/lib/engine/rules/catalog.ts` (+ `catalog.test.ts` REQUIRED), `src/lib/engine/readiness.ts`, `src/lib/plan/inputs.ts`, `src/lib/ui/recovery.ts`, `src/lib/ui/today-band.ts`, `src/app/page.tsx`.

---

### Task 1: Oura connection table and env

**Files:** Modify `src/db/schema.ts`, `src/lib/env.ts`, `src/lib/env.test.ts`; create `drizzle/0023_*.sql` via drizzle-kit; create `src/lib/oura/connection.ts`, `src/lib/oura/connection.test.ts`.

**Interfaces:**
- Produces:
  ```ts
  // schema.ts — same columns as whoopConnection, but ouraUserId: text("oura_user_id") (nullable)
  export const ouraConnection: PgTable; // "oura_connection", single row id = 1
  // env.ts
  export function ouraEnv(env?: Env): { OURA_CLIENT_ID: string; OURA_CLIENT_SECRET: string; OURA_REDIRECT_URI: string }; // throws "Oura is not configured for this deployment (WEARABLE is not oura)"
  // oura/connection.ts
  export type OuraTokenSet = { accessToken: string; refreshToken: string; expiresAt: Date; scope: string };
  export async function saveOuraConnection(db: Db, t: OuraTokenSet, ouraUserId: string | null): Promise<void>;
  export async function loadOuraConnection(db: Db): Promise<(OuraTokenSet & { status: "connected" | "needs_reconnect" }) | null>;
  export async function setOuraConnectionStatus(db: Db, status: "connected" | "needs_reconnect"): Promise<void>;
  ```

- [ ] **Step 1: Failing tests.** `connection.test.ts`: save → load round-trips the tokens (stored encrypted: the raw row's `access_token_enc` ≠ the plain token); a second save updates the single row; `setOuraConnectionStatus(db, "needs_reconnect")` shows on load. `env.test.ts`: `ouraEnv(parseEnv({ ...noWhoop, WEARABLE: "oura", ...oura }))` returns the three values; `ouraEnv(parseEnv(valid))` throws `/Oura is not configured/`.
- [ ] **Step 2:** `npx vitest run src/lib/oura/connection.test.ts src/lib/env.test.ts` → FAIL.
- [ ] **Step 3: Implement**, then `DATABASE_URL="postgresql://x:y@127.0.0.1:1/none" npx drizzle-kit generate`. Expected: one new file `drizzle/0023_*.sql` containing only `CREATE TABLE "oura_connection"`.
- [ ] **Step 4:** the two test files pass; full suite green.
- [ ] **Step 5: Commit** — `feat(oura): connection table and env`

---

### Task 2: Oura OAuth, tokens and client

**Files:** Create `src/lib/oura/oauth.ts`, `tokens.ts`, `client.ts` (+ `oauth.test.ts`, `tokens.test.ts`, `client.test.ts`). Follow the shapes and test style of `src/lib/whoop/{oauth,tokens,client}.ts` (`vi.stubGlobal("fetch", ...)`).

**Interfaces:**
- Consumes: `ouraEnv()`, `saveOuraConnection`, `loadOuraConnection`, `setOuraConnectionStatus` (Task 1).
- Produces:
  ```ts
  // oauth.ts
  export const OURA_AUTH_URL = "https://cloud.ouraring.com/oauth/authorize";
  export const OURA_TOKEN_URL = "https://api.ouraring.com/oauth/token";
  export const OURA_API_BASE = "https://api.ouraring.com/v2";
  export const OURA_SCOPES = "daily heartrate workout personal";
  export function buildOuraAuthorizeUrl(state: string): string;
  export async function exchangeOuraCode(code: string): Promise<OuraTokenSet>;
  // tokens.ts
  export class OuraReconnectRequired extends Error {}
  export async function getValidOuraToken(db: Db): Promise<string>;      // refresh when < 1 day left
  export async function refreshOuraAfterUnauthorized(db: Db, stale: string): Promise<string>;
  export function resetOuraTokenStateForTests(): void;
  // client.ts
  export class OuraRateLimited extends Error {}
  export async function ouraGet<T>(db: Db, path: string, query?: Record<string, string>): Promise<T>;
  export async function ouraListAll<T>(db: Db, collection: string, startDay: string, endDay: string): Promise<T[]>; // follows next_token
  ```

- [ ] **Step 1: Failing tests.**
  - `oauth.test.ts`: the authorize URL has `response_type=code`, `client_id`, `redirect_uri`, `scope=daily heartrate workout personal`, `state`; `exchangeOuraCode` posts `grant_type=authorization_code` with `client_id`, `client_secret`, `redirect_uri`, and maps `{access_token, refresh_token, expires_in: 2591999, scope}` to a token set expiring ~30 days out.
  - `tokens.test.ts`: (a) a token with > 1 day left is returned without a fetch; (b) with < 1 day left it refreshes **and the new refresh token is what's stored**; (c) two concurrent `getValidOuraToken` calls make one refresh request; (d) a refresh answered 400 sets `needs_reconnect` and throws `OuraReconnectRequired`; a second call then throws without fetching.
  - `client.test.ts`: `ouraListAll` follows `next_token` across two pages and concatenates `data`; a 401 refreshes once and retries; a second 401 sets `needs_reconnect`; a 429 throws `OuraRateLimited` (no waiting).
- [ ] **Step 2:** `npx vitest run src/lib/oura` → FAIL.
- [ ] **Step 3: Implement** mirroring WHOOP's single-flight refresh. Differences from WHOOP: no `scope` param on refresh; refresh margin 24 h; on 429 throw immediately.
- [ ] **Step 4:** `npx vitest run src/lib/oura` → pass; full suite green.
- [ ] **Step 5: Commit** — `feat(oura): OAuth, token refresh and API client`

---

### Task 3: Normalize Oura days into the app's tables

**Files:** Create `src/lib/oura/normalize.ts`, `normalize.test.ts`. Pure functions, no DB.

**Interfaces:**
- Produces:
  ```ts
  export type OuraDayInput = {
    day: string;                         // YYYY-MM-DD
    readiness: { id: string; score: number | null } | null;
    dailySleep: { score: number | null } | null;
    sleeps: OuraSleep[];                 // every sleep whose `day` is this day
    activity: { total_calories: number | null } | null;
  };
  export function ouraCycleId(day: string): number;            // "2026-12-17" → 20261217
  export function normalizeOuraDay(d: OuraDayInput, tz: string, now: Date): {
    cycle: typeof cycles.$inferInsert;
    recovery: typeof recoveries.$inferInsert | null;            // null when no readiness
    sleeps: (typeof sleeps.$inferInsert)[];
  };
  export function normalizeOuraWorkout(w: OuraWorkout): typeof workouts.$inferInsert;
  ```
  Mapping (exact):
  - cycle: `id` = `ouraCycleId(day)`; `start` = local midnight of `day` in `tz`; `end` = next local midnight, or `null` if that is after `now`; `timezoneOffset` = `tz`'s offset at `start` as `±HH:MM`; `scoreState` = `"SCORED"`; `kcal` = `total_calories`; `kilojoule` = `kcal × 4.184`; `strain`, `avgHr`, `maxHr` = null.
  - main sleep = the `long_sleep` with the largest `total_sleep_duration`; every other sleep has `nap: true`.
  - sleeps: `id`, `cycleId` (main sleep only, else null), `start`/`end` from `bedtime_start`/`bedtime_end`, `timezoneOffset` from `bedtime_start`'s offset, `scoreState` `"SCORED"`, minutes = seconds ÷ 60 (`asleepMin` = total, `lightMin`, `swsMin` = deep, `remMin`, `awakeMin`), `performancePct` = daily_sleep `score` (main sleep only), `efficiencyPct` = `efficiency`, `respiratoryRate` = `average_breath`, every `need*` and `consistencyPct` null.
  - recovery (when readiness exists): `cycleId`; `sleepId` = main sleep id or `oura-none-<day>`; `scoreState` = `"SCORED"` when `score` is a number else `"PENDING_SCORE"`; `recoveryScore` = `score`; `hrvRmssdMs` = main sleep `average_hrv`; `rhr` = main sleep `lowest_heart_rate`; `spo2Pct`, `skinTempC` = null; `userCalibrating` = false.
  - workout: `id`, `start`/`end` from the datetimes, `timezoneOffset` from `start_datetime`, `sportName` = `activity`, `sportId` null, `scoreState` `"SCORED"`, `kcal` = `calories`, `kilojoule` = × 4.184, `distanceM` = `distance`, everything else null.

- [ ] **Step 1: Failing tests** (made-up values):
  - `ouraCycleId("2026-12-17") === 20261217`.
  - A full day in `America/Chicago`: cycle start `2026-12-17T06:00:00Z`, end `2026-12-18T06:00:00Z`, offset `-06:00`, kcal 2100; recovery score 74, HRV and RHR from the long sleep; the long sleep gets the cycle id and daily sleep score; a `late_nap` the same day has `nap: true`, `cycleId: null`.
  - **DST:** day `2026-11-01`: start `2026-11-01T05:00:00Z`, end `2026-11-02T06:00:00Z`, offset `-05:00`.
  - **Today:** with `now` inside the day, `end` is null.
  - **No sleep:** readiness without sleeps → `sleepId: "oura-none-2026-12-17"`, HRV and RHR null.
  - **No readiness:** recovery is null; the cycle still exists.
  - Workout maps as listed.
- [ ] **Step 2:** `npx vitest run src/lib/oura/normalize.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Use `zonedLocalToUtc` / `toZonedLocal` from `src/lib/log/dates.ts` for midnights and offsets.
- [ ] **Step 4:** pass; full suite green.
- [ ] **Step 5: Commit** — `feat(oura): map Oura days into cycles, recoveries and sleeps`

---

### Task 4: Oura sync

**Files:** Create `src/lib/oura/sync.ts`, `sync.test.ts`, `src/lib/oura/ensure-fresh.ts`, `ensure-fresh.test.ts`; modify `src/db/schema.ts` (`whoopRaw.resource` enum only).

**Interfaces:**
- Consumes: `ouraListAll`, `ouraGet` (Task 2), `normalizeOuraDay`, `normalizeOuraWorkout` (Task 3), `relinkRecent` from `src/lib/log/link-whoop`.
- Produces:
  ```ts
  export const OURA_SYNC_KEY = "oura";
  export const OURA_BACKFILL_DAYS = 90;
  export const OURA_LOOKBACK_DAYS = 2;
  export type OuraSyncCounts = { days: number; recoveries: number; sleeps: number; workouts: number };
  export async function syncOuraDays(db: Db, startDay: string, endDay: string, tz: string, now?: Date): Promise<OuraSyncCounts>;
  export async function syncOuraRecent(db: Db, tz: string, now?: () => Date): Promise<OuraSyncCounts>; // range from sync_state
  export async function ensureOuraFresh(db: Db, tz: string, maxAgeMin?: number, now?: () => Date): Promise<FreshResult>;
  ```
  - `syncOuraDays` fetches the five collections for the range, groups by `day`, upserts cycles, recoveries, sleeps and workouts (overwrite on conflict, like WHOOP's `setAll`), deletes the placeholder recovery for a day only by upserting on `cycleId` (one recovery per cycle), stores each payload in `whoop_raw` under its `oura_*` resource, writes `personal_info` to `whoop_raw` as resource `body`, id `current`, payload `{ height_meter: height, weight_kilogram: weight }` (so the calorie estimate's existing `whoopBody()` reads it), sets `sync_state` key `oura`, then calls `relinkRecent` (errors logged, not thrown).
  - `syncOuraRecent`: no `sync_state` row → `OURA_BACKFILL_DAYS` back through today; else from (last sync's local day − `OURA_LOOKBACK_DAYS`) through today.
  - `ensureOuraFresh`: same contract as WHOOP's `ensureFresh` (`disconnected` / `fresh` / `synced`, `syncDue` with `SYNC_MAX_AGE_MIN`), `OuraReconnectRequired` → `"disconnected"`.

- [ ] **Step 1: Failing tests** with `ouraListAll`/`ouraGet` mocked (`vi.mock("./client")`):
  - First sync requests `start_date` = today − 90 days; a second sync requests from the last sync day − 2.
  - Two days of data produce 2 cycles, their recoveries, sleeps and a workout; re-running the same sync leaves the same row counts.
  - **Placeholder then real sleep:** sync a day with readiness only (`oura-none-…`), then the same day with its long sleep → exactly one recovery row for that cycle, now with the real sleep id.
  - `whoop_raw` gets `body/current` with `{ height_meter: 1.65, weight_kilogram: 60 }`.
  - `ensureOuraFresh` returns `disconnected` with no connection, `fresh` within 30 minutes, `synced` after.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** pass; full suite green.
- [ ] **Step 5: Commit** — `feat(oura): sync with a 90-day backfill`

---

### Task 5: Oura behind the wearable layer; connect routes

**Files:** Create `src/lib/wearable/oura.ts` (+ test), `src/app/api/oura/connect/route.ts`, `src/app/auth/oura/callback/route.ts` (+ tests in the style of the WHOOP route tests); modify `src/lib/wearable/index.ts`, `index.test.ts`, `src/proxy.ts`, `src/app/api/whoop/connect/route.ts`, `src/app/auth/whoop/callback/route.ts`, `src/app/api/webhooks/whoop/route.ts`.

**Interfaces:**
- Consumes: everything above; `Wearable`, `connectCopy` (plan 1).
- Produces: `ouraWearable: Wearable` with `id "oura"`, `label "Oura"`, `recoveryLabel "Readiness"`, `hasStrain false`, `syncKey "oura"`, `connectPath "/api/oura/connect"`; `cronSync` returns `{ skipped: "disconnected" }`, `{ skipped: "rate_limited" }` or the sync counts; `disconnect` deletes the connection and the `oura` sync_state row (Oura has no revoke call in this plan). `getWearable("oura")` returns it.

- [ ] **Step 1: Failing tests.**
  - `index.test.ts`: replace "refuses oura until it exists" with `getWearable("oura").label === "Oura"`, and `connectCopy(getWearable("oura"), "none")` → `{ message: "Connect Oura to see your readiness, sleep and activity.", button: "Connect Oura" }`. (This is the one planned test change.)
  - `oura.test.ts`: `connectionStatus` none/connected/needs_reconnect; `cronSync` mapping as above (sync mocked).
  - Callback route: state mismatch → 400; good code → tokens saved, redirect to `/?connected=1`, `oura_state` cookie cleared.
  - **WHOOP routes off-WHOOP:** with `WEARABLE=oura`, `GET /api/whoop/connect`, `GET /auth/whoop/callback` and `POST /api/webhooks/whoop` return 404; with the default they behave as today (existing tests unchanged).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement.** The Oura connect route mirrors WHOOP's (session check, `oura_state` cookie, redirect to `buildOuraAuthorizeUrl`). The callback reads `personal_info` only to store the user id if present (null is fine). Add `/auth/oura/callback` to `PUBLIC_PATHS` (same reason as WHOOP's: it must pass the proxy and does its own session check). WHOOP routes check `appConfig().wearable !== "whoop"` first and return `new NextResponse("Not found", { status: 404 })`.
- [ ] **Step 4:** pass; full suite green; `npx tsc --noEmit`; `npx eslint src`.
- [ ] **Step 5: Commit** — `feat(oura): Oura behind the wearable layer, with connect routes`

---

### Task 6: Readiness colors per wearable

**Files:** Modify `src/lib/engine/rules/catalog.ts`, `catalog.test.ts`, `src/lib/engine/readiness.ts` (+ test), `src/lib/plan/inputs.ts`, `src/lib/ui/recovery.ts` (+ test), `src/lib/ui/today-band.ts`, `src/app/page.tsx`.

**Interfaces:**
- Produces:
  ```ts
  // catalog: "recovery.colorOura": rule<ColorParams>, params { green: 70, yellow: 60 }, evidence "practice"
  export function colorRuleId(w: WearableId): "recovery.color" | "recovery.colorOura"; // in readiness.ts
  // DayInputs gains: wearable?: WearableId  (default "whoop")
  export function recoveryBand(score: number | null, w?: WearableId): Band | null; // default "whoop"
  ```
  - Rule text: statement `"Oura readiness ≥70 is green, 60-69 is yellow, ≤59 is red."` built from params; why ≤ 120 characters, e.g. `"Oura calls 70+ good and 85+ optimal; below 70 it says to pay attention, so lower scores ease the day."`; citation: Oura's published readiness guidance (an Oura help or blog page that states the 85/70 bands; **verify the URL loads with `curl -sI` before committing**); caveat: the 60 cutoff for red is this app's choice, not Oura's.
  - `readiness()` uses the chosen rule's params and fires the chosen rule id. `loadDayInputs` sets `wearable` from `getWearable().id`. `recoveryBand` reads the same params instead of the hard-coded 67/34. `page.tsx` and `today-band.ts` pass `getWearable().id`.

- [ ] **Step 1: Failing tests.**
  - `readiness.test.ts`: with `wearable: "oura"`, scores 72 → green, 65 → yellow, 55 → red, and the fired color rule id is `recovery.colorOura`; with no `wearable`, 67 → green, 66 → yellow, 33 → red and the id is `recovery.color` (owner unchanged).
  - `recovery.test.ts`: `recoveryBand(67)` "good", `recoveryBand(66)` "caution", `recoveryBand(33)` "low"; `recoveryBand(70, "oura")` "good", `(69, "oura")` "caution", `(59, "oura")` "low".
  - `catalog.test.ts`: add `"recovery.colorOura": ["green", "yellow"]` to REQUIRED.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** full suite green, tsc, eslint, and the build check loop.
- [ ] **Step 5: Commit** — `feat(oura): readiness colors on Oura's scale`

---

### Ship (owner's OK required)

- [ ] Before asking: confirm the Oura thresholds (70/60) with the owner. Then ask "Ship plan 2?". On "Yes, ship it": apply migration 0023 to prod (`npx tsx --env-file=.env.production.local scripts/migrate.ts`), squash `oura-connection` onto `main`, secret check, push, poll status, check the live app (owner's Today and Settings unchanged). Her deployment is plan 6; until then the Oura code is dormant in the owner's app.
