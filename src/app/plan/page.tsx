import Link from "next/link";
import { ICON_FOR_KIND, Icon } from "@/components/icon";
import { BigNum, Cap, Card, PageSkeleton } from "@/components/ui/ui";
import { AppPage } from "@/components/ui/app-page";
import type { SessionKind } from "@/db/schema";
import { getPlanSettings } from "@/lib/plan/settings";
import { titleCase } from "@/lib/ui/title-case";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { TabBar } from "@/components/tab-bar";
import { getDb } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { RULES } from "@/lib/engine/rules/catalog";
import { getEnv } from "@/lib/env";
import { addDays, localDate, weekStart } from "@/lib/log/dates";
import { getDayPlan, getWeekPlan, holdDayView, loggedChanges, type WeekMeta } from "@/lib/plan/service";
import {
  dayHeading,
  detailNotes,
  INTENSITY_LABEL,
  effortLine,
  sessionMetaLabel,
  intervalsLine,
  KIND_LABEL,
  weekCard,
  PHASE_LABEL,
  parseWeekParam,
  prescriptionLine,
  shortDay,
  structureLine,
  weekStrip,
  WEEKDAYS,
  type RxLine,
} from "@/lib/plan/view";
import { WeekPicker } from "./week-picker";
import { ChangeView } from "@/components/change-view";
import { CheckButton } from "@/components/check-button";
import { canUncheck, changeFor, type ChangeView as Change } from "@/lib/plan/today-view";
import { PlanHeader } from "./plan-nav";
import { StripBox } from "./strip-box";
import styles from "./plan.module.css";
import { getWearable } from "@/lib/wearable";

const DAYS_PER_WEEK = 7;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

type ViewSession = {
  key: string;
  before?: { kind: string; title: string; durationMin: number; intensity: string };
  id: string;
  completedRef: string | null;
  completedManual: boolean;
  kind: string;
  title: string;
  durationMin: number;
  intensity: string;
  details: Record<string, unknown>;
  ruleIds: string[];
  status: "planned" | "done" | "skipped";
  reasons: { ruleId: string; text: string }[];
  adjusted: boolean;
  adjustedLabel?: string;
};

const STRIP_LABEL = { done: "Done", today: "Today", future: "Planned", missed: "Missed", rest: "Rest" } as const;

const RULE_WHY = RULES as Record<string, { why: string } | undefined>;

const INTENSITY_CLASS: Record<string, string> = {
  z1: styles.intEasy,
  z2: styles.intEasy,
  easy: styles.intEasy,
  tempo: styles.intHard,
  threshold: styles.intMax,
  intervals: styles.intMax,
  strength: styles.intStrength,
};

/** Static shell; the week (session + DB reads) streams in. */
export default function PlanPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <AppPage>
        <PlanHeader active="week" title="Plan" />
        <Suspense fallback={<PageSkeleton cards={[2, 1, 4, 4]} hot />}>
          <WeekContent searchParams={searchParams} />
        </Suspense>
      </AppPage>
      <TabBar active="plan" />
    </>
  );
}

async function WeekContent({ searchParams }: { searchParams: SearchParams }) {
  if (!(await requireSession())) redirect("/login");
  const sp = await searchParams;
  const tz = getEnv().OWNER_TZ;
  const now = new Date();
  const today = localDate(now, tz);
  const ws = parseWeekParam(sp.week, today);
  const isCurrent = ws === weekStart(today);
  const db = getDb();

  // Today's sessions are adapted (with reasons); every other day shows the stored plan.
  // getDayPlan marks this week and makes sure it exists, so the week read can skip that.
  const todayPlan = isCurrent ? await getDayPlan(db, today, now, tz) : null;
  const pastDays = Array.from({ length: DAYS_PER_WEEK }, (_, i) => addDays(ws, i)).filter((d) => d < today);
  // Past days show what their logged rules changed (read only). These reads load together.
  const [days, logged, settings] = await Promise.all([
    getWeekPlan(db, ws, now, tz, { prepared: isCurrent }),
    Promise.all(pastDays.map(async (d) => [d, await loggedChanges(db, d)] as const)),
    getPlanSettings(db, now, tz),
  ]);
  const loggedByDay = new Map(logged);

  // An active pain hold or restricted joint status also changes this week's later days, for
  // display only (stored rows are untouched; each day is adapted in full when it comes).
  const hold = todayPlan && (todayPlan.readiness.painHold || todayPlan.readiness.jointRestricted) ? todayPlan.readiness : null;

  const meta = days.flatMap((d) => d.sessions).map((s) => (s.details as { week?: WeekMeta }).week).find(Boolean);
  const strip = weekStrip(days, today);
  const card = weekCard(settings, meta ?? null, isCurrent, today);
  const fitness = settings.planKind === "fitness";
  // What a pain hold or restricted joints change: her plan has no runs.
  const swapped = fitness ? "jumps are removed and Pilates is optional" : "runs and jumps are swapped";

  return (
    <>
      <Card hot>
        <Cap>{card.cap}</Cap>
        <BigNum unit={card.unit}>{card.value}</BigNum>
        <p className={styles.countdownDate}>{card.line}</p>
      </Card>

      <nav className={styles.weekNav} aria-label="Week">
        <Link href={`/plan?week=${addDays(ws, -DAYS_PER_WEEK)}`} className={styles.weekArrow} aria-label="Previous week">
          <Icon name="chevron-left" size={20} />
        </Link>
        <div className={styles.weekLabel}>
          <WeekPicker key={ws} weekStart={ws} label={`${shortDay(ws)} – ${shortDay(addDays(ws, DAYS_PER_WEEK - 1))}`} />
          {meta && fitness ? (
            <div className={styles.weekMeta}>Week {meta.index + 1}</div>
          ) : meta ? (
            <div className={styles.weekMeta}>
              Week {meta.index + 1} · {PHASE_LABEL[meta.phase as keyof typeof PHASE_LABEL] ?? meta.phase}
              {meta.recovery ? " · Recovery Week" : ""}
              {meta.gainPhase ? " · Gain Phase" : ""}
            </div>
          ) : null}
          {!isCurrent ? (
            <Link href="/plan" className={styles.thisWeek}>
              Back to This Week
            </Link>
          ) : null}
        </div>
        <Link href={`/plan?week=${addDays(ws, DAYS_PER_WEEK)}`} className={styles.weekArrow} aria-label="Next week">
          <Icon name="chevron-right" size={20} />
        </Link>
      </nav>

      <ol className={styles.strip} aria-label="This week at a glance">
        {days.map((d, i) => (
          <li
            key={d.date}
            className={styles.stripDay}
            data-state={strip[i]}
            aria-label={`${WEEKDAYS[i]}: ${STRIP_LABEL[strip[i]]}`}
          >
            <StripBox state={strip[i]} />
            <span className={styles.stripInitial} aria-hidden="true">
              {WEEKDAYS[i][0]}
            </span>
          </li>
        ))}
      </ol>

      {hold?.painHold ? (
        <p className={styles.banner} role="status">
          Pain hold active: {swapped}. Log your pain daily to clear it.
        </p>
      ) : hold ? (
        <p className={styles.banner} role="status">
          Joint status restricted: {swapped}. Change it in{" "}
          <Link href="/plan/settings" className={styles.whyLink}>
            Plan Settings
          </Link>
          .
        </p>
      ) : null}

      {days.every((d) => d.sessions.length === 0) ? (
        <p className={styles.emptyWeek}>
          {fitness && ws < weekStart(settings.seasonStart)
            ? `No sessions planned this week. Your plan starts ${dayHeading(settings.seasonStart)}.`
            : "No sessions planned this week. It may be outside the season, or in the past."}
        </p>
      ) : null}

      {days.map((d) => {
        const isToday = d.date === today;
        const sessions: ViewSession[] =
          isToday && todayPlan
            ? todayPlan.sessions.map((s) => ({ ...s, key: s.id }))
            : hold && d.date > today
              ? holdDayView(d.sessions, hold).map((s) => ({ ...s, key: s.id, adjustedLabel: "Changed for the Hold" }))
              : d.sessions.map((s) => ({
                key: s.id,
                id: s.id,
                completedRef: s.completedRef,
                completedManual: s.completedManual,
                kind: s.kind,
                title: s.title,
                durationMin: s.durationMin,
                intensity: s.intensity,
                details: s.details as Record<string, unknown>,
                ruleIds: s.ruleIds,
                status: s.status,
                reasons: [],
                adjusted: false,
              }));
        return (
          <Card key={d.date} className={isToday ? styles.dayToday : undefined}>
            <div className={styles.dayHead}>
              <h2 className={styles.dayName}>{dayHeading(d.date)}</h2>
              {isToday ? <span className={styles.todayBadge}>Today</span> : null}
              {isToday && todayPlan && todayPlan.readiness.color !== "unknown" ? (
                <span className={styles.colorBadge}>{getWearable().recoveryLabel}: {titleCase(todayPlan.readiness.color)}</span>
              ) : null}
            </div>
            {sessions.length ? (
              <ul className={styles.sessions}>
                {sessions.map((s) => (
                  <Session key={s.key} s={s} checkable={d.date <= today} change={changeFor(s, loggedByDay.get(d.date)?.get(s.id))} />
                ))}
              </ul>
            ) : (
              <p className={styles.empty}>Nothing Planned</p>
            )}
          </Card>
        );
      })}
    </>
  );
}

function Session({ s, checkable, change }: { s: ViewSession; checkable: boolean; change: Change | null }) {
  const rx = s.details.prescription as RxLine[] | undefined;
  const iv = s.details.intervals as { runMin: number; walkMin: number; reps: number } | undefined;
  const st = s.details.structure as { warmUpMin: number; hardMin: number; coolDownMin: number } | undefined;
  const notes = detailNotes(s.details);
  const why = [...new Set([...s.ruleIds, ...s.reasons.map((r) => r.ruleId)])];

  return (
    <li className={styles.session}>
      <div className={styles.sessionRow}>
      <details className={styles.sessionDetails}>
        <summary className={styles.summary}>
          <span className={styles.sessionTop}>
            <span className={styles.kind}>
              <Icon name={ICON_FOR_KIND[s.kind as SessionKind] ?? "flag"} size={14} />
              {KIND_LABEL[s.kind] ?? titleCase(s.kind)}
            </span>
            <span className={styles.sessionTitle}>{titleCase(s.title)}</span>
          </span>
          <span className={styles.sessionMeta}>
            {s.durationMin > 0 ? <span>{s.durationMin} min</span> : null}
            {s.kind !== "rest" && sessionMetaLabel(s.kind, s.intensity) ? (
              <span className={INTENSITY_CLASS[s.intensity] ?? styles.badge}>{sessionMetaLabel(s.kind, s.intensity)}</span>
            ) : null}
            {s.status === "done" && !(checkable && s.kind !== "rest") ? (
              <span className={styles.done}>
                <Icon name="check" /> Done
              </span>
            ) : null}
            {s.status === "skipped" ? <span className={styles.skipped}>Skipped</span> : null}
            {s.adjusted ? <span className={styles.adjusted}>{s.adjustedLabel ?? "Adjusted Today"}</span> : null}
            {change && !s.adjusted ? <span className={styles.adjusted}>Changed</span> : null}
          </span>
        </summary>
        <div className={styles.sessionBody}>
          {change ? <ChangeView {...change} /> : null}
          {!change && s.reasons.length ? (
            <ul className={styles.reasons}>
              {s.reasons.map((r, i) => (
                <li key={i}>{r.text}</li>
              ))}
            </ul>
          ) : null}
          {rx?.length ? (
            <ul className={styles.lines}>
              {rx.map((p, i) => (
                <li key={i} className={styles.line}>
                  {prescriptionLine(p)}
                  {p.note ? <span className={styles.lineNote}>{p.note}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {effortLine(s.kind, s.intensity) ? <p className={styles.lineNote}>{effortLine(s.kind, s.intensity)}</p> : null}
          {iv ? <p className={styles.line}>{intervalsLine(iv)}</p> : null}
          {st ? <p className={styles.line}>{structureLine(st, INTENSITY_LABEL[s.intensity]?.toLowerCase() ?? s.intensity)}</p> : null}
          {notes.length ? (
            <ul className={styles.lines}>
              {notes.map((n, i) => (
                <li key={i} className={styles.lineNote}>
                  {n}
                </li>
              ))}
            </ul>
          ) : null}
          {why.length ? (
            <div>
              <p className={styles.whyTitle}>Why</p>
              <ul className={styles.whyList}>
                {why.map((id) => (
                  <li key={id}>
                    <a href={`/plan/library#${id}`} className={styles.whyLink}>
                      {RULE_WHY[id]?.why ?? id}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </details>
      {checkable && s.kind !== "rest" ? (
        <CheckButton
          sessionId={s.id}
          done={s.status === "done" || s.completedRef !== null}
          locked={(s.status === "done" || s.completedRef !== null) && !canUncheck(s)}
        />
      ) : null}
      </div>
    </li>
  );
}
