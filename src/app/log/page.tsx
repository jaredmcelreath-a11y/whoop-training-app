import { redirect } from "next/navigation";
import { Reenter } from "@/components/reenter";
import { getWeightTrend, latestReadings, type MetricReading } from "@/lib/log/body";
import { unlinkedWhoopCardio, readingBoxOpen } from "@/lib/log/log-boxes";
import { Suspense } from "react";
import Link from "next/link";
import { Icon, type IconName } from "@/components/icon";
import { TabBar } from "@/components/tab-bar";
import { Cap, Card, PageSkeleton } from "@/components/ui/ui";
import { AppPage } from "@/components/ui/app-page";
import { getLogHub, pickTodayLift } from "@/lib/log/hub";
import { getDayPlan } from "@/lib/plan/service";
import { titleCase } from "@/lib/ui/title-case";
import { getDb } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";

import { localDate } from "@/lib/log/dates";
import { ReadingForm, WeightForm } from "./forms";
import { dismissWorkoutAction } from "./actions";
import styles from "./log.module.css";
import { visibility } from "@/lib/ui/visibility";
import { getWearable } from "@/lib/wearable";
import { getPlanSettings } from "@/lib/plan/settings";

const SECTIONS: { href: string; label: string; icon: IconName }[] = [
  { href: "/log/strength", label: "Strength", icon: "lift" },
  { href: "/log/cardio", label: "Swim / Bike / Run", icon: "bike" },
  { href: "/log/pain", label: "Pain Check", icon: "alert" },
  { href: "/log/sweat", label: "Sweat Test", icon: "drop" },
  { href: "/log/scans", label: "Scans", icon: "scale" },
  { href: "/log/labs", label: "Labs", icon: "chart" },
];

/** The page shell is static; everything that reads the session or the DB streams in. */
export default function LogPage() {
  return (
    <>
      <AppPage title="Log">
        <Suspense fallback={<PageSkeleton cards={[3, 1, 2]} />}>
          <LogContent />
        </Suspense>
      </AppPage>
      <TabBar active="log" />
    </>
  );
}

async function LogContent() {
  if (!(await requireSession())) redirect("/login");
  const db = getDb();
  const tz = getEnv().OWNER_TZ;
  const now = new Date();
  const today = localDate(now, tz);
  const wearable = getWearable();
  // VO2 max and WHOOP Age are read off the WHOOP app; other wearables have no such box.
  const whoopWeekly = visibility("triathlon", wearable).whoopWeekly;
  // Independent reads load together. Today's adapted sessions are the same list Today shows (a
  // hold or swap drops the lift).
  const [readings, weight, needDetails, hub, day, plan] = await Promise.all([
    whoopWeekly ? latestReadings(db, today) : Promise.resolve(null),
    getWeightTrend(db, now, tz),
    unlinkedWhoopCardio(db, now),
    getLogHub(db, now, tz),
    getDayPlan(db, today, now, tz).catch((err) => {
      console.error("getDayPlan failed:", err);
      return null;
    }),
    getPlanSettings(db, now, tz),
  ]);
  // A fitness plan has no swims, rides or runs to log: its cardio is walks and the Stairmaster.
  const cardioLabel = visibility(plan.planKind, wearable).raceSettings ? null : "Cardio";
  const weighedToday = weight.latest?.date === today ? weight.latest : null;
  const planned = day ? pickTodayLift(day.sessions.map((x) => ({ ...x, status: x.completedRef !== null ? "done" : x.status }))) : null;

  return (
    <>
      {hub.active ? (
        <Card hot href={`/log/strength/${hub.active.id}`}>
          <Cap>Strength · In Progress</Cap>
          <p className={styles.hotTitle}>{planned ? titleCase(planned.title) : "Strength Session"}</p>
          {hub.active.lastExercise ? <p className={styles.sub}>Last: {hub.active.lastExercise}</p> : null}
          <p className={styles.sub}>
            {hub.active.setCount} {hub.active.setCount === 1 ? "set" : "sets"} logged · started{" "}
            {new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(hub.active.startedAt)}
          </p>
          <span className={styles.hotAction}>
            Resume <Icon name="chevron-right" size={16} />
          </span>
        </Card>
      ) : planned ? (
        <Card hot href="/log/strength">
          <Cap>Today&apos;s Lift</Cap>
          <p className={styles.hotTitle}>{titleCase(planned.title)}</p>
          <p className={styles.sub}>{planned.durationMin} min planned</p>
          <span className={styles.hotAction}>
            Start <Icon name="chevron-right" size={16} />
          </span>
        </Card>
      ) : null}

      <nav className={styles.tiles} aria-label="Log sections">
        {SECTIONS.map((s) => (
          <Link key={s.href} href={s.href} className={styles.tile}>
            <Icon name={s.icon} size={22} />
            <span>{s.href === "/log/cardio" && cardioLabel ? cardioLabel : s.label}</span>
          </Link>
        ))}
      </nav>

      <Card>
        <section id="weight">
          {/* Remounts after each save so the box collapses once today's weight is in. */}
          <Reenter
            key={weighedToday ? `w-${weighedToday.loggedAt.getTime()}` : "w-none"}
            title={<Cap>Weight</Cap>}
            open={!weighedToday}
            summary={weighedToday ? `Logged ${weighedToday.lb.toFixed(1)} lb today` : null}
          >
            <WeightForm />
          </Reenter>
        </section>
      </Card>
      {readings ? (
        <Card>
          <section id="weekly">
            {(["vo2max", "whoopAge"] as const).map((m) => (
              <ReadingBox key={m} metric={m} latest={readings[m]} today={today} />
            ))}
          </section>
        </Card>
      ) : null}

      {needDetails.length ? (
        <Card>
          <Cap>{wearable.label} Workouts Missing Details</Cap>
          <p className={styles.sub}>Add distance, pool length or watts so pace and power show in Progress.</p>
          <ul className={styles.detailsList}>
            {needDetails.map((w) => (
              <li key={w.id} className={styles.detailsRow}>
                <span className={styles.detailsText}>
                  <Icon name={w.kind === "swim" ? "swim" : w.kind === "bike" ? "bike" : "run"} size={16} />{" "}
                  {titleCase(w.kind)} · {w.durationMin} min ·{" "}
                  {new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "2-digit" }).format(w.start)}
                </span>
                <span className={styles.detailsActions}>
                  <form action={dismissWorkoutAction.bind(null, w.id)}>
                    <button type="submit" className={styles.dismiss}>
                      Not a Workout
                    </button>
                  </form>
                  <Link href={`/log/cardio?kind=${w.kind}&whoop=${encodeURIComponent(w.id)}`} className={styles.detailsLink}>
                    Add Details
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}

const READING_TITLE = { vo2max: "VO2 Max", whoopAge: "WHOOP Age" } as const;

/** One Healthspan number: open until it's due, then collapsed to its latest value and date. */
function ReadingBox({ metric, latest, today }: { metric: "vo2max" | "whoopAge"; latest: MetricReading | null; today: string }) {
  const title = READING_TITLE[metric];
  return (
    // Remounts after each save so the box collapses once today's reading is in.
    <Reenter
      key={latest ? `${metric}-${latest.date}-${latest.value}` : `${metric}-none`}
      title={<Cap>{title}</Cap>}
      open={readingBoxOpen(latest?.date ?? null, today)}
      summary={latest ? `${title} ${latest.value} · ${shortDate(latest.date)}` : null}
    >
      <ReadingForm metric={metric} />
    </Reenter>
  );
}

const shortDate = (d: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${d}T00:00:00Z`));

