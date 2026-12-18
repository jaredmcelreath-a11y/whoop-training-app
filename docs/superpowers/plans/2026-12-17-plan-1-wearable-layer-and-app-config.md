# Plan 1: Wearable layer and app config — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put WHOOP behind a `Wearable` interface and add per-deployment config (`WEARABLE`, `APP_NAME`, `APP_ACCENT`), with the owner's app behaving exactly as today.

**Architecture:** A small `src/lib/app-config.ts` reads the three new env vars with safe defaults (no secrets needed, so `next build` without env still works). `src/lib/wearable/` defines the `Wearable` interface, a WHOOP implementation that wraps the existing `src/lib/whoop/*` functions unchanged, and `getWearable()`. App code that today imports WHOOP modules directly (sync action, cron, settings, Today) goes through `getWearable()` instead.

**Tech Stack:** Next.js 16 App Router, TypeScript, zod 4, Drizzle (PGlite in tests), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-17-second-app-oura-fitness-design.md` (§1, §2, "Order of work" steps 1–2). This is plan 1 of 6; Oura, the fitness plan, the lose goal, screen visibility and the second deployment are later plans.

## Global Constraints

- The owner's app must not change behavior. Every existing test passes; the only allowed test edits are mechanical (import paths, an added default argument). A test whose expected values would change means stop and rule.
- Defaults reproduce today: `WEARABLE` = `whoop`, `APP_NAME` = `Seventy3`, `APP_ACCENT` unset (CSS accent unchanged).
- Existing URLs stay: `/api/whoop/connect`, `/auth/whoop/callback`, `/api/webhooks/whoop`, `/api/cron/sync` (the WHOOP developer app has these registered).
- `src/lib/whoop/*` internals are not rewritten; the WHOOP wearable wraps them.
- Next.js 16: read `node_modules/next/dist/docs/` before touching layout/metadata/manifest code.
- Shell setup: `export PATH="$HOME/.local/node/bin:$PATH"`. Build check: `for i in 1 2; do DATABASE_URL="postgresql://build:check@127.0.0.1:1/none" npx next build > /tmp/b.log 2>&1 && { echo build ok; break; }; done` (the first try often fails; the retry is the result).
- Work on branch `wearable-layer`; commits stay local. Shipping (squash to `main`, push) happens only with the owner's "Yes, ship it". Commit author: `git -c user.email=jaredmcelreath-a11y@users.noreply.github.com commit`, message ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No migrations in this plan.

## Review Focus

1. A mistyped `WEARABLE` (e.g. `Whoop`, `oura2`) fails loudly with the variable named, never silently falls back to WHOOP. → Task 1 test.
2. `APP_ACCENT` is injected into a style attribute, so anything but a plain `#rrggbb` hex (e.g. `red;}body{display:none`) must be rejected. → Task 1 test.
3. `next build` with no env vars except a dummy `DATABASE_URL` keeps passing: branding and wearable selection must not call `getEnv()` (which requires secrets). → Task 1 test (`appConfig({})`) and Task 4 build check.
4. `WEARABLE=oura` before Oura exists must fail clearly, not crash deep in a WHOOP call. → Task 2 test.
5. The reconnect banner and Settings card still say "WHOOP" for the owner, word for word. → Task 3 test of `connectCopy`.

## File Structure

- Create `src/lib/app-config.ts` — parses `WEARABLE`, `APP_NAME`, `APP_ACCENT` from a source object; defaults; no secrets.
- Modify `src/lib/env.ts` — WHOOP vars required only when `WEARABLE` is `whoop`; `OURA_CLIENT_ID/SECRET/REDIRECT_URI` required only when `oura`.
- Create `src/lib/wearable/types.ts` — `Wearable`, `WearableId`, `ConnectionStatus`, `FreshResult`.
- Create `src/lib/wearable/whoop.ts` — `whoopWearable: Wearable`, wrapping `src/lib/whoop/*`.
- Create `src/lib/wearable/index.ts` — `getWearable()`, `connectCopy()`.
- Modify `src/lib/whoop/ensure-fresh.ts` — re-export `FreshResult` from `wearable/types` (keep the name exported here for existing tests).
- Rename `src/app/whoop-actions.ts` → `src/app/sync-actions.ts` (`syncWearableAction`); `src/app/whoop-sync.tsx` → `src/app/wearable-sync.tsx` (`WearableSync`).
- Modify `src/app/api/cron/sync/route.ts`, `src/app/settings/actions.ts`, `src/app/settings/page.tsx`, `src/app/settings/disconnect-button.tsx`, `src/lib/today.ts`, `src/app/page.tsx`.
- Modify `src/app/layout.tsx`, `src/app/manifest.ts`, `src/app/login/page.tsx` — name and accent from `appConfig()`.
- Tests: `src/lib/app-config.test.ts` (new), `src/lib/env.test.ts`, `src/lib/wearable/index.test.ts` (new), `src/lib/wearable/whoop.test.ts` (new).

---

### Task 1: App config and conditional env

**Files:**
- Create: `src/lib/app-config.ts`, `src/lib/app-config.test.ts`
- Modify: `src/lib/env.ts`, `src/lib/env.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type WearableId = "whoop" | "oura"; // defined in src/lib/wearable/types.ts (Task 2); Task 1 creates that file with just this type
  export type AppConfig = { wearable: WearableId; name: string; accent: string | null };
  export function appConfig(source?: Record<string, string | undefined>): AppConfig; // default source: process.env; memoized only for the default source
  ```
  `Env` gains `WEARABLE: WearableId` (default `"whoop"`), optional `OURA_CLIENT_ID`, `OURA_CLIENT_SECRET`, `OURA_REDIRECT_URI`; the three `WHOOP_*` become optional in the type and required by refinement when `WEARABLE === "whoop"`.

- [ ] **Step 1: Write failing tests** in `src/lib/app-config.test.ts`:

```ts
it("defaults to WHOOP, Seventy3 and no accent override", () => {
  expect(appConfig({})).toEqual({ wearable: "whoop", name: "Seventy3", accent: null });
});
it("reads oura, a name and a hex accent", () => {
  expect(appConfig({ WEARABLE: "oura", APP_NAME: "Daily", APP_ACCENT: "#ff88aa" }))
    .toEqual({ wearable: "oura", name: "Daily", accent: "#ff88aa" });
});
it("rejects an unknown wearable, naming the variable", () => {
  expect(() => appConfig({ WEARABLE: "Whoop" })).toThrowError(/WEARABLE/);
  expect(() => appConfig({ WEARABLE: "oura2" })).toThrowError(/WEARABLE/);
});
it("accepts only #rrggbb accents", () => {
  for (const bad of ["red", "#fff", "red;}body{display:none", "#12345g"])
    expect(() => appConfig({ APP_ACCENT: bad })).toThrowError(/APP_ACCENT/);
});
it("rejects an empty or over-30-character name", () => {
  expect(() => appConfig({ APP_NAME: "" })).toThrowError(/APP_NAME/);
  expect(() => appConfig({ APP_NAME: "x".repeat(31) })).toThrowError(/APP_NAME/);
});
```

  And in `src/lib/env.test.ts` (keep every existing test unchanged):

```ts
const oura = { OURA_CLIENT_ID: "o", OURA_CLIENT_SECRET: "os", OURA_REDIRECT_URI: "http://localhost:3000/api/oura/callback" };
const { WHOOP_CLIENT_ID: _a, WHOOP_CLIENT_SECRET: _b, WHOOP_REDIRECT_URI: _c, ...noWhoop } = valid;

it("with WEARABLE=oura, needs the Oura vars and not the WHOOP ones", () => {
  expect(() => parseEnv({ ...noWhoop, WEARABLE: "oura", ...oura })).not.toThrow();
  expect(() => parseEnv({ ...noWhoop, WEARABLE: "oura" })).toThrowError(/OURA_CLIENT_ID[\s\S]*OURA_CLIENT_SECRET[\s\S]*OURA_REDIRECT_URI/);
});
it("with WEARABLE unset or whoop, still needs the WHOOP vars", () => {
  expect(() => parseEnv(noWhoop)).toThrowError(/WHOOP_CLIENT_ID/);
  expect(parseEnv(valid).WEARABLE).toBe("whoop");
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/lib/app-config.test.ts src/lib/env.test.ts`
Expected: FAIL (module `./app-config` not found; WEARABLE cases fail).

- [ ] **Step 3: Implement `appConfig` and the env refinement**

`appConfig` uses its own small zod schema (not `getEnv`) and throws `Invalid app config:\n<VAR>: <message>` lines like `parseEnv` does. In `env.ts`, use `superRefine` to add one issue per missing var for the selected wearable, with `path: [name]`, so the existing "lists every missing variable" test still matches in order.

- [ ] **Step 4: Run them to see them pass**, plus the whole suite

Run: `npx vitest run src/lib/app-config.test.ts src/lib/env.test.ts && npx vitest run 2>&1 | grep -E "×|Tests  "`
Expected: all pass, no `×`.

- [ ] **Step 5: Commit** — `git add src/lib/app-config.* src/lib/env.* src/lib/wearable/types.ts` · message `feat(config): WEARABLE, APP_NAME and APP_ACCENT`

---

### Task 2: The Wearable interface and the WHOOP implementation

**Files:**
- Modify: `src/lib/wearable/types.ts`; `src/lib/whoop/ensure-fresh.ts` (re-export only)
- Create: `src/lib/wearable/whoop.ts`, `src/lib/wearable/index.ts`, `src/lib/wearable/whoop.test.ts`, `src/lib/wearable/index.test.ts`

**Interfaces:**
- Consumes: `appConfig()` (Task 1); `ensureFresh`, `loadConnection`, `syncRecent`, `disconnectWhoop`, `WhoopReconnectRequired`, `WhoopRateLimited` from `src/lib/whoop/*`.
- Produces:
  ```ts
  // types.ts
  export type ConnectionStatus = "none" | "connected" | "needs_reconnect";
  export type FreshResult = "synced" | "fresh" | "disconnected";
  export interface Wearable {
    id: WearableId;
    label: string;            // "WHOOP"
    recoveryLabel: string;    // "Recovery"
    hasStrain: boolean;       // true
    syncKey: string;          // sync_state key: "whoop"
    connectPath: string;      // "/api/whoop/connect"
    connectionStatus(db: Db): Promise<ConnectionStatus>;
    ensureFresh(db: Db): Promise<FreshResult>;
    cronSync(db: Db): Promise<Record<string, unknown>>; // exactly the JSON the cron route returns today
    disconnect(db: Db): Promise<void>;
  }
  // index.ts
  export function getWearable(id?: WearableId): Wearable; // default appConfig().wearable
  ```

- [ ] **Step 1: Write failing tests**

`whoop.test.ts` (PGlite via `createTestDb`, `vi.mock("@/lib/whoop/sync", () => ({ syncRecent: vi.fn() }))` as the cron route test does):

```ts
it("reports none, connected and needs_reconnect from whoop_connection", async () => {
  expect(await whoopWearable.connectionStatus(db)).toBe("none");
  await saveConnection(db, tokens, 1);
  expect(await whoopWearable.connectionStatus(db)).toBe("connected");
  await setConnectionStatus(db, "needs_reconnect");
  expect(await whoopWearable.connectionStatus(db)).toBe("needs_reconnect");
});
it("cronSync skips when disconnected and returns sync counts when connected", async () => {
  expect(await whoopWearable.cronSync(db)).toEqual({ skipped: "disconnected" });
  await saveConnection(db, tokens, 1);
  vi.mocked(syncRecent).mockResolvedValueOnce({ cycles: 1, recoveries: 1, sleeps: 1, workouts: 0 });
  expect(await whoopWearable.cronSync(db)).toEqual({ cycles: 1, recoveries: 1, sleeps: 1, workouts: 0 });
  expect(syncRecent).toHaveBeenLastCalledWith(db, 7);
});
it("cronSync maps reconnect and rate limits to skipped", async () => {
  await saveConnection(db, tokens, 1);
  vi.mocked(syncRecent).mockRejectedValueOnce(new WhoopReconnectRequired());
  expect(await whoopWearable.cronSync(db)).toEqual({ skipped: "disconnected" });
  vi.mocked(syncRecent).mockRejectedValueOnce(new WhoopRateLimited(/* match its constructor */));
  expect(await whoopWearable.cronSync(db)).toEqual({ skipped: "rate_limited" });
});
```

(Use the token fixture and constructors the existing `cron/sync/route.test.ts` and `tokens.test.ts` use.)

`index.test.ts`:

```ts
it("defaults to WHOOP with today's labels", () => {
  const w = getWearable("whoop");
  expect([w.id, w.label, w.recoveryLabel, w.hasStrain, w.syncKey, w.connectPath])
    .toEqual(["whoop", "WHOOP", "Recovery", true, "whoop", "/api/whoop/connect"]);
});
it("refuses oura until it exists", () => {
  expect(() => getWearable("oura")).toThrowError(/Oura is not available yet/);
});
```

- [ ] **Step 2: Run them to see them fail** — `npx vitest run src/lib/wearable` → FAIL (modules missing).

- [ ] **Step 3: Implement** `whoopWearable` as a thin object over the existing functions: `cronSync` moves the body of today's cron `GET` (after auth) verbatim; `ensureFresh` calls the existing `ensureFresh(db)`; `disconnect` calls `disconnectWhoop`; `connectionStatus` reads `whoop_connection` id 1. `getWearable("oura")` throws `new Error("Oura is not available yet")`. In `whoop/ensure-fresh.ts`, replace the local `FreshResult` type with `export type { FreshResult } from "@/lib/wearable/types"`.

- [ ] **Step 4: Run them to see them pass**, plus the whole suite — `npx vitest run 2>&1 | grep -E "×|Tests  "` → no `×`.

- [ ] **Step 5: Commit** — `feat(wearable): a Wearable interface with WHOOP behind it`

---

### Task 3: Route the app through the wearable

**Files:**
- Rename/modify: `src/app/whoop-actions.ts` → `src/app/sync-actions.ts`; `src/app/whoop-sync.tsx` → `src/app/wearable-sync.tsx`
- Modify: `src/app/api/cron/sync/route.ts`, `src/app/settings/actions.ts`, `src/app/settings/page.tsx`, `src/app/settings/disconnect-button.tsx`, `src/lib/today.ts`, `src/app/page.tsx`, `src/lib/wearable/index.ts`, `src/lib/wearable/index.test.ts`

**Interfaces:**
- Consumes: `getWearable()`, `Wearable` (Task 2).
- Produces:
  ```ts
  // wearable/index.ts
  export function connectCopy(w: Pick<Wearable, "label">, status: ConnectionStatus):
    { message: string; button: string } | null; // null when connected
  // sync-actions.ts
  export async function syncWearableAction(): Promise<FreshResult | "failed">;
  // today.ts
  export async function getTodaySummary(db: Db, now: Date, tz: string, wearable?: Wearable): Promise<TodaySummary>; // default getWearable()
  ```
  `DisconnectButton` takes a `label: string` prop (it's a client component; it can't read env).

- [ ] **Step 1: Write failing tests** in `src/lib/wearable/index.test.ts` — the owner's copy, word for word as it is in `page.tsx` today:

```ts
it("keeps today's banner copy for WHOOP", () => {
  const w = getWearable("whoop");
  expect(connectCopy(w, "connected")).toBeNull();
  expect(connectCopy(w, "none")).toEqual({
    message: "Connect WHOOP to see your recovery, sleep and strain.", button: "Connect WHOOP" });
  expect(connectCopy(w, "needs_reconnect")).toEqual({
    message: "WHOOP stopped accepting this app's access. Reconnect to keep syncing.", button: "Reconnect WHOOP" });
});
```

- [ ] **Step 2: Run it to see it fail** — `npx vitest run src/lib/wearable/index.test.ts` → FAIL (`connectCopy` missing).

- [ ] **Step 3: Implement and rewire**
  - `connectCopy` builds the strings from `label`, reproducing today's WHOOP text exactly. Copy for other wearables is plan 2's concern.
  - Cron route: after the auth check, `return NextResponse.json(await getWearable().cronSync(getDb()))`.
  - `syncWearableAction` calls `getWearable().ensureFresh(getDb())`, same session check and `"failed"` handling as today. `WearableSync` is `WhoopSync` renamed; `page.tsx` imports it and `syncDue` (unchanged import from `@/lib/whoop/ensure-fresh` is fine).
  - `today.ts`: connection from `wearable.connectionStatus(db)`, sync row by `wearable.syncKey`.
  - `page.tsx` `Banner` and Settings' `WhoopSection` (rename `WearableSection`): text from `connectCopy` / `wearable.label`, link `wearable.connectPath`, status from `connectionStatus`.
  - `settings/actions.ts`: `getWearable().disconnect(getDb())`.
  - Leave WHOOP Age, the weekly WHOOP form, "WHOOP Workouts Missing Details" and `link-whoop` as they are; a later plan hides them per wearable.

- [ ] **Step 4: Run tests, lint, types** — `npx vitest run 2>&1 | grep -E "×|Tests  "; npx tsc --noEmit; npx eslint src | tail -1` → no `×`, no type errors, no new lint errors (the existing `_id` warning in `service.test.ts` is pre-existing). The cron route test passes unchanged.

- [ ] **Step 5: Commit** — `refactor: app code reaches WHOOP through the wearable layer`

---

### Task 4: App name and accent from config

**Files:**
- Modify: `src/app/layout.tsx`, `src/app/manifest.ts`, `src/app/login/page.tsx`
- Test: `src/app/__tests__/pwa-metadata.test.ts` (unchanged; must still pass)

**Interfaces:**
- Consumes: `appConfig()` (Task 1).

- [ ] **Step 1: Write a failing test** in `src/app/__tests__/pwa-metadata.test.ts` (add; keep existing tests):

```ts
it("takes the app name from APP_NAME", async () => {
  vi.stubEnv("APP_NAME", "Daily");
  vi.resetModules();
  const { default: manifest } = await import("../manifest");
  expect(manifest().name).toBe("Daily");
  expect(manifest().short_name).toBe("Daily");
  vi.unstubAllEnvs();
});
```

  (If `appConfig` memoizes the default source, `vi.resetModules()` clears it.)

- [ ] **Step 2: Run it to see it fail** — `npx vitest run src/app/__tests__/pwa-metadata.test.ts` → FAIL (`Seventy3`).

- [ ] **Step 3: Implement**
  - `manifest.ts`: `name`/`short_name` from `appConfig().name`. Description: `"Personal training dashboard."` only if a test doesn't pin the current text; otherwise leave it.
  - `layout.tsx`: `metadata.title` and `appleWebApp.title` from `appConfig().name`; when `accent` is non-null, set `style={{ ["--accent" as string]: accent }}` on `<html>`. Check `node_modules/next/dist/docs/` for whether `metadata` may read env at module scope under cacheComponents; if not, use `generateMetadata`.
  - `login/page.tsx`: the `<h1>` shows `appConfig().name`.

- [ ] **Step 4: Run everything, including the build check**

Run: `npx vitest run 2>&1 | grep -E "×|Tests  "; npx tsc --noEmit; npx eslint src | tail -1;` then the build check loop from Global Constraints.
Expected: no `×`; `build ok` with no env vars beyond the dummy `DATABASE_URL`.

- [ ] **Step 5: Commit** — `feat(config): app name and accent per deployment`

---

### Ship (owner's OK required)

- [ ] Show the owner the squashed diff summary and ask "Ship plan 1?". On "Yes, ship it": squash `wearable-layer` onto `main` as one commit (`refactor: wearable layer and per-app config`), run the staged-names secret check, push, poll the commit status until not pending, and load the live Today and Settings pages if Chrome is connected (WHOOP banner/status text unchanged, sync on open still works).
