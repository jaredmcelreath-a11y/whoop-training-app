import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { getTodaySummary, unscoredLabel, type TodaySummary } from "@/lib/today";
import { getDayPlan, getStrainTarget, storedDaySessions, type DaySession } from "@/lib/plan/service";
import { getPlanSettings } from "@/lib/plan/settings";
import { visibility } from "@/lib/ui/visibility";
import type { StrainTarget } from "@/lib/engine/strain-target";
import { recoveryBand } from "@/lib/ui/recovery";
import { weightHint } from "@/lib/ui/weight-hint";
import { syncDue } from "@/lib/whoop/ensure-fresh";
import { connectCopy, getWearable, type Wearable } from "@/lib/wearable";
import { addDays, localDate, weekStart } from "@/lib/log/dates";
import { Icon } from "@/components/icon";
import { MiniRing } from "@/components/mini-ring";
import { ensureWeekProjection, savedWeekProjection, type SavedProjection } from "@/lib/plan/projection";
import { hms } from "@/lib/ui/projection-view";
import { RecoveryRing } from "@/components/recovery-ring";
import { TabBar } from "@/components/tab-bar";
import { Cap, Card, Page, PageGlow, StatChip } from "@/components/ui/ui";
import styles from "./today.module.css";
import { ActivityRing } from "./activity-ring";
import { TodayFuel } from "./today-fuel";
import { TodayTraining } from "./today-training";
import { WearableSync } from "./wearable-sync";
import { LogReminder } from "./log-reminder";
import { noonOf, parseTodayDate } from "./today-date";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** The page shell is static; everything that reads the session or the DB streams in. */
export default function TodayPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <Page glow="none">
        <header className={styles.header}>
          <h1 className={styles.title}>Today</h1>
          <Link href="/settings" className={styles.settingsLink} aria-label="Settings">
            <Icon name="settings" size={20} />
          </Link>
        </header>
        <Suspense fallback={<TodaySkeleton wearable={getWearable()} />}>
          <TodayContent searchParams={searchParams} />
        </Suspense>
      </Page>
      <TabBar active="today" />
    </>
  );
}

async function TodayContent({ searchParams }: { searchParams: SearchParams }) {
  if (!(await requireSession())) redirect("/login");

  const tz = getEnv().OWNER_TZ;
  const realNow = new Date();
  const today = localDate(realNow, tz);
  const day = parseTodayDate((await searchParams).date, today);
  if (day === null) redirect("/");
  const { date, past } = day;

  const db = getDb();
  const now = past ? noonOf(date, tz) : realNow;
  // The summary, the day's sessions and the race projection don't depend on each other, so they
  // load together. Today is adapted; a past day is its stored rows only (getDayPlan would mark,
  // generate and log). The projection is saved on first view; a past day only reads it.
  const ws = weekStart(date);
  const wearable = getWearable();
  // Strain and the race projection show only where they apply (her app has neither).
  const show = visibility((await getPlanSettings(db, realNow, tz)).planKind, wearable);
  const [t, sessions, projection] = await Promise.all([
    getTodaySummary(db, now, tz),
    (past ? storedDaySessions(db, date) : getDayPlan(db, date, realNow, tz).then((p) => p.sessions)).catch((err): DaySession[] | null => {
      console.error("getDayPlan failed:", err);
      return null;
    }),
    !show.raceProjection
      ? Promise.resolve(null)
      : (past ? savedWeekProjection(db, ws) : ensureWeekProjection(db, ws, tz)).catch((err): SavedProjection | null => {
          console.error("race projection failed:", err);
          return null;
        }),
  ]);
  const score = t.recovery?.score ?? null;
  const band = recoveryBand(score, wearable.id);

  // The strain target uses the day's sessions, so it comes after them.
  let target: StrainTarget | null = null;
  try {
    target = sessions && show.strain ? await getStrainTarget(db, date, sessions, tz) : null;
  } catch (err) {
    console.error("getStrainTarget failed:", err);
  }

  return (
    <>
      <PageGlow glow={band ?? "accent"} />
      <nav className={styles.dayNav} aria-label="Day">
        <Link href={`/?date=${addDays(date, -1)}`} className={styles.arrow} aria-label="Previous day">
          <Icon name="chevron-left" size={20} />
        </Link>
        <div className={styles.dayLabel}>
          <p className={styles.meta}>{formatDate(now, tz)}</p>
          {past ? (
            <Link href="/" className={styles.todayLink}>
              Back to Today
            </Link>
          ) : null}
        </div>
        {past ? (
          <Link
            href={addDays(date, 1) === today ? "/" : `/?date=${addDays(date, 1)}`}
            className={styles.arrow}
            aria-label="Next day"
          >
            <Icon name="chevron-right" size={20} />
          </Link>
        ) : (
          <span aria-hidden="true" />
        )}
      </nav>
      {past ? null : <Banner connection={t.connection} />}
      <div className={show.strain || wearable.hasActivity ? styles.rings : `${styles.rings} ${styles.ringsTwo}`}>
        <SleepRing t={t} />
        <div>
          <RecoveryRing
            score={score}
            band={band}
            pendingLabel={t.recovery ? unscoredLabel(t.recovery.state) : "No Data"}
            label={wearable.recoveryLabel}
          />
          <p className={styles.ringSub}>
            7-day avg {t.recovery?.avg7 == null ? "—" : `${Math.round(t.recovery.avg7)}%`}
          </p>
        </div>
        {show.strain ? <StrainRing t={t} target={target} /> : null}
        {wearable.hasActivity ? <ActivityRing activity={t.activity} /> : null}
      </div>
      <div className={styles.chips}>
        <HrvChip t={t} />
        <StatChip label="Resting HR" value={t.rhr === null ? null : `${Math.round(t.rhr)} bpm`} />
        <WeightChip t={t} />
      </div>
      {past ? null : (
        <Suspense fallback={null}>
          <LogReminder db={db} date={date} />
        </Suspense>
      )}
      {/* Just the time; the split, goal and chart are on /projection. */}
      {projection ? (
        <Card hot href="/projection">
          <Cap>Projected Finish</Cap>
          <p className={styles.restDay}>{hms(projection.totalS)}</p>
        </Card>
      ) : null}
      {/* These two read `date` against the real clock, so a past day never adapts or generates. */}
      <TodayTraining db={db} date={date} sessions={sessions} past={past} />
      <TodayFuel db={db} date={date} now={realNow} tz={tz} past={past} />
      {/* A past day is read only: no sync. Today syncs after it is shown (WearableSync). */}
      {past ? null : (
        <WearableSync
          brand={wearable.label}
          label={t.lastSyncedAt ? `Last synced ${formatDateTime(t.lastSyncedAt, tz)}` : "Not synced yet"}
          due={t.connection === "connected" && syncDue(t.lastSyncedAt, realNow)}
        />
      )}
    </>
  );
}

function Banner({ connection }: { connection: TodaySummary["connection"] }) {
  const wearable = getWearable();
  const copy = connectCopy(wearable, connection);
  if (!copy) return null;
  return (
    <div className={styles.banner} role="status">
      <p>{copy.message}</p>
      <a href={wearable.connectPath} className={styles.bannerButton}>
        {copy.button}
      </a>
    </div>
  );
}

const PENDING = "Pending";

function SleepRing({ t }: { t: TodaySummary }) {
  const s = t.sleep;
  const pct = s?.performancePct ?? null;
  const caption = s?.asleepMin == null ? (s?.needMin == null ? null : `Need ${hm(s.needMin)}`) : hm(s.asleepMin) + (s.needMin == null ? "" : ` / ${hm(s.needMin)}`);
  return (
    <div className={styles.miniRing}>
      <MiniRing
        label="Sleep"
        value={pct}
        max={100}
        display={pct === null ? "" : `${Math.round(pct)}%`}
        tone="sleep"
        band={null}
        pendingLabel={s ? PENDING : "No Data"}
      />
      <p className={styles.ringCap}>Sleep</p>
      {caption ? <p className={styles.ringSub}>{caption}</p> : null}
    </div>
  );
}

const STRAIN_MAX = 21;

function StrainRing({ t, target }: { t: TodaySummary; target: StrainTarget | null }) {
  const noCycle = t.recovery === null && t.sleep === null;
  return (
    <div className={styles.miniRing}>
      <MiniRing
        label="Strain"
        value={t.dayStrain}
        max={STRAIN_MAX}
        display={t.dayStrain === null ? "" : t.dayStrain.toFixed(1)}
        tone="strain"
        band={target ? { low: target.low, high: target.high } : null}
        pendingLabel={noCycle ? "No Data" : PENDING}
      />
      <p className={styles.ringCap}>Strain</p>
      {target ? (
        <p className={styles.ringSub}>
          Target {target.low}–{target.high}
          {target.estimate ? " · Estimate" : ""}
        </p>
      ) : null}
    </div>
  );
}

function HrvChip({ t }: { t: TodaySummary }) {
  const h = t.hrv;
  const avg = h?.avg30 == null ? null : Math.round(h.avg30);
  let value: string | null = null;
  let hint = avg === null ? "30-day avg —" : `30-day avg ${avg}`;
  if (h && h.ms === null && t.recovery) value = unscoredLabel(t.recovery.state);
  if (h && h.ms !== null) {
    const ms = Math.round(h.ms);
    value = `${ms} ms`;
    if (avg !== null) hint = `${ms >= avg ? "↑" : "↓"} vs 30-day avg ${avg}`;
  }
  return <StatChip label="HRV" value={value} hint={hint} />;
}

function WeightChip({ t }: { t: TodaySummary }) {
  const w = t.weight;
  const value = w.latest ? `${w.latest.lb.toFixed(1)} lb` : null;
  return <StatChip label="Weight" icon="scale" value={value} hint={weightHint(w)} href="/log#weight" />;
}

/** The rings come from the wearable alone: plan settings aren't loaded yet. */
function TodaySkeleton({ wearable }: { wearable: Pick<Wearable, "hasStrain" | "hasActivity" | "recoveryLabel"> }) {
  const third = wearable.hasStrain ? "Strain" : wearable.hasActivity ? "Activity" : null;
  return (
    <div aria-busy="true">
      <p className={styles.meta}>&nbsp;</p>
      <div className={third ? styles.rings : `${styles.rings} ${styles.ringsTwo}`}>
        <div className={styles.miniRing}>
          <MiniRing label="Sleep" value={null} max={100} display="" tone="sleep" band={null} pendingLabel="Loading" />
          <p className={styles.ringCap}>Sleep</p>
        </div>
        <RecoveryRing score={null} band={null} pendingLabel="Loading" label={wearable.recoveryLabel} />
        {third ? (
          <div className={styles.miniRing}>
            <MiniRing label={third} value={null} max={STRAIN_MAX} display="" tone="strain" band={null} pendingLabel="Loading" />
            <p className={styles.ringCap}>{third}</p>
          </div>
        ) : null}
      </div>
      <div className={styles.chips}>
        {["HRV", "Resting HR", "Weight"].map((l) => (
          <StatChip key={l} label={l} value={null} hint="Loading…" />
        ))}
      </div>
    </div>
  );
}

/** Minutes as h:mm, e.g. 460 → "7:40". */
function hm(min: number): string {
  const m = Math.round(min);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

function formatDate(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(d);
}

function formatDateTime(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(d);
}
