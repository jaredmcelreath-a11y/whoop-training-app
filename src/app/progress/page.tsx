import Link from "next/link";
import { BigNum, Cap, Card, Meter, PageSkeleton } from "@/components/ui/ui";
import { AppPage } from "@/components/ui/app-page";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { LineChart } from "@/components/line-chart";
import { TabBar } from "@/components/tab-bar";
import { getDb } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { listMarkers, type MarkerSummary } from "@/lib/log/records";
import { getBodyProgress, type BodyProgress } from "@/lib/progress/body";
import { splitAtGaps, type LiftSeries, type Point, type Range } from "@/lib/progress/series";
import { getTrainingProgress, type TrainingProgress } from "@/lib/progress/training";
import { gainLine, liftChart, scanBodyFatPct, minSec, paceLabel, parseRange, RANGE_LABEL, RANGES, scanSplitText, shortDate, signed1, thousands } from "@/lib/progress/view";
import styles from "./progress.module.css";
import { getPlanSettings } from "@/lib/plan/settings";
import { visibility } from "@/lib/ui/visibility";
import { getWearable } from "@/lib/wearable";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const ADHERENCE_WEEKS = 8;
const MIN_LIFT_WEEKS = 2;
const FAILED = "Couldn't load this section";

/** Static shell; the progress (session + DB reads) streams in. */
export default function ProgressPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <AppPage>
        <h1 className={styles.title}>Progress</h1>
        <Suspense fallback={<PageSkeleton cards={[2, 5, 3]} hot />}>
          <ProgressContent searchParams={searchParams} />
        </Suspense>
      </AppPage>
      <TabBar active="progress" />
    </>
  );
}

/** Runs a loader; a failure becomes null so its sections fail soft. */
async function safe<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (err) {
    console.error("progress section failed", err);
    return null;
  }
}

async function ProgressContent({ searchParams }: { searchParams: SearchParams }) {
  if (!(await requireSession())) redirect("/login");
  const sp = await searchParams;
  const range = parseRange(sp.range);
  const tz = getEnv().OWNER_TZ;
  const now = new Date();
  const db = getDb();

  const body = await safe(() => getBodyProgress(db, now, tz, range));
  const markers = await safe(() => listMarkers(db));
  const training = await safe(() => getTrainingProgress(db, now, tz, range));
  // Race paces, power and VO2 max are for a triathlon plan.
  const show = visibility((await getPlanSettings(db, now, tz)).planKind, getWearable());

  return (
    <>
      <nav className={styles.ranges} aria-label="Range">
        {RANGES.map((r) => (
          <Link
            key={r}
            href={`/progress?range=${r}`}
            className={r === range ? styles.rangeActive : styles.range}
            aria-current={r === range ? "page" : undefined}
          >
            {RANGE_LABEL[r]}
          </Link>
        ))}
      </nav>
      {body ? (
        body.bodyGoal === "recomp" ? (
          <RecompCard body={body} />
        ) : body.bodyGoal === "lose" ? (
          <LoseCard body={body} />
        ) : (
          <GainCard body={body} />
        )
      ) : null}
      <Section title="Weight" data={body}>
        {(b) => <WeightSection body={b} />}
      </Section>
      <Section title="Body Scans" data={body}>
        {(b) => <ScansSection body={b} />}
      </Section>
      <LabsCard markers={markers} />
      <LiftsCard lifts={training?.lifts ?? null} range={range} />
      {show.enduranceProgress ? (
        <Section title="Endurance" data={training}>
          {(t) => <EnduranceSection training={t} />}
        </Section>
      ) : null}
      <Section title="Adherence" data={training}>
        {(t) => <AdherenceSection training={t} />}
      </Section>
    </>
  );
}

function Section<T>({ title, data, children }: { title: string; data: T | null; children: (d: T) => ReactNode }) {
  // Loader failures arrive here as null (see safe); the views below are pure.
  return (
    <Card>
      <h2 className={styles.cardTitle}>{title}</h2>
      {data === null ? <p className={styles.error}>{FAILED}</p> : children(data)}
    </Card>
  );
}

const lb1 = (x: number | null) => (x === null ? "—" : (Math.round(x * 10) / 10).toFixed(1));

/** Recomp: the scale should hold steady, so the card leads with body fat from the latest scan. */
function RecompCard({ body }: { body: BodyProgress }) {
  const latest = body.scans.at(-1);
  const bf = latest ? scanBodyFatPct(latest) : null;
  const rate =
    body.rateLbPerWeek === null ? "Not enough weigh-ins for a rate yet" : `Weight ${signed1(body.rateLbPerWeek)} lb/wk · aim: about steady`;
  return (
    <Card hot>
      <Cap>Recomp</Cap>
      {bf === null || !latest ? (
        <p className={styles.text}>Log a body scan to track lean vs fat.</p>
      ) : (
        <>
          <BigNum unit="% body fat">{bf.toFixed(1)}</BigNum>
          <p className={styles.small}>Latest scan {shortDate(latest.scannedOn)}</p>
        </>
      )}
      <p className={styles.text}>{rate}</p>
      {body.scans.length ? <p className={styles.small}>{scanSplitText(body.scanDelta, body.scans.length)}</p> : null}
    </Card>
  );
}

function LoseCard({ body }: { body: BodyProgress }) {
  const { gain } = body;
  return (
    <Card hot>
      <Cap>Lose</Cap>
      {gain.gainedLb === null ? (
        <p className={styles.text}>Weigh in to see your change since your start.</p>
      ) : (
        <BigNum unit="lb since start">{signed1(gain.gainedLb)}</BigNum>
      )}
      <p className={styles.text}>{rateLine(body)}</p>
    </Card>
  );
}

/** "−0.6 lb/wk · target −0.8 lb/wk", or a note when there are too few weigh-ins. */
function rateLine(body: BodyProgress): string {
  return body.rateLbPerWeek === null
    ? "Not enough weigh-ins for a rate yet."
    : `${signed1(body.rateLbPerWeek)} lb/wk` + (body.targetRateLbPerWeek === null ? "" : ` · target ${signed1(body.targetRateLbPerWeek)} lb/wk`);
}

function GainCard({ body }: { body: BodyProgress }) {
  const { gain } = body;
  return (
    <Card hot>
      <Cap>Gain Goal</Cap>
      {gain.gainedLb === null ? (
        <p className={styles.text}>{gainLine(gain)}</p>
      ) : (
        <>
          <BigNum unit={`/ ${gain.goalLb} lb`}>{signed1(gain.gainedLb)}</BigNum>
          <Meter value={Math.max(gain.gainedLb, 0)} max={gain.goalLb} tone="accent" label="Gain toward goal" />
          <p className={styles.text}>{rateLine(body)}</p>
        </>
      )}
    </Card>
  );
}

/** The chart only: the gain and rate are on the goal card above. The lose goal has no goal line. */
function WeightSection({ body }: { body: BodyProgress }) {
  const { gain } = body;
  const goal = body.bodyGoal !== "lose" && gain.startLb !== null ? gain.startLb + gain.goalLb : undefined;
  return (
    <>
      <LineChart
        segments={splitAtGaps(body.weights)}
        secondary={splitAtGaps(body.avg7)}
        goal={goal}
        unit="lb (7-day avg)"
        dotUnit="lb"
        label="Body weight with 7-day average and goal line"
        emptyText="Log your weight to see a chart"
        emptyHref="/log#weight"
      />
      {goal !== undefined ? <p className={styles.small}>Dashed line: goal weight {lb1(goal)} lb</p> : null}
    </>
  );
}

function ScansSection({ body }: { body: BodyProgress }) {
  if (body.scans.length === 0) {
    return (
      <Link href="/log/scans" className={styles.link}>
        Log a Body Scan
      </Link>
    );
  }
  return (
    <>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Date</th>
              <th>Weight</th>
              <th>Lean</th>
              <th>Fat</th>
            </tr>
          </thead>
          <tbody>
            {[...body.scans].reverse().map((s, i) => (
              <tr key={`${s.scannedOn}-${i}`}>
                <td>{shortDate(s.scannedOn)}</td>
                <td>{lb1(s.weightLb)}</td>
                <td>{lb1(s.leanMassLb)}</td>
                <td>{lb1(s.fatMassLb)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={styles.small}>Pounds. {scanSplitText(body.scanDelta, body.scans.length)}</p>
    </>
  );
}

/** Lifts start closed like Labs: one row or chart per exercise makes a long card. */
function LiftsCard({ lifts, range }: { lifts: LiftSeries[] | null; range: Range }) {
  if (lifts === null || lifts.length === 0) {
    return (
      <Section title="Lifts" data={lifts}>
        {(l) => <LiftsSection lifts={l} range={range} />}
      </Section>
    );
  }
  return (
    <Card>
      <details className={styles.labs}>
        <summary className={styles.labsSummary}>
          <h2 className={styles.cardTitle}>Lifts</h2>
          <span className={styles.labsCount}>
            {lifts.length} {lifts.length === 1 ? "exercise" : "exercises"}
          </span>
        </summary>
        <LiftsSection lifts={lifts} range={range} />
      </details>
    </Card>
  );
}

/** Labs start closed: the marker list is long and read less often than the rest. */
function LabsCard({ markers }: { markers: MarkerSummary[] | null }) {
  if (markers === null || markers.length === 0) {
    return (
      <Section title="Labs" data={markers}>
        {() => (
          <Link href="/log/labs" className={styles.link}>
            Log a Lab Panel
          </Link>
        )}
      </Section>
    );
  }
  return (
    <Card>
      <details className={styles.labs}>
        <summary className={styles.labsSummary}>
          <h2 className={styles.cardTitle}>Labs</h2>
          <span className={styles.labsCount}>
            {markers.length} {markers.length === 1 ? "marker" : "markers"}
          </span>
        </summary>
        <LabsList markers={markers} />
      </details>
    </Card>
  );
}

function LabsList({ markers }: { markers: MarkerSummary[] }) {
  return (
    <ul className={styles.list}>
      {markers.map((m) => (
        <li key={m.marker.toLowerCase()} className={styles.row}>
          <Link href={`/progress/labs/${encodeURIComponent(m.marker)}`} className={styles.rowLink}>
            <span className={styles.rowMain}>
              {m.marker}
              {m.latest.flag ? <span className={styles.flag}>{m.latest.flag}</span> : null}
            </span>
            <span className={styles.rowSide}>
              {m.latest.value} {m.latest.unit}
              <br />
              {shortDate(m.latest.drawnOn)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function LiftsSection({ lifts, range }: { lifts: LiftSeries[]; range: Range }) {
  if (lifts.length === 0) {
    return (
      <Link href="/log/strength" className={styles.link}>
        Log a Strength Session
      </Link>
    );
  }
  return (
    <>
      <p className={styles.sub}>
        Total weight moved per week (sets × reps × weight), last {RANGE_LABEL[range].toLowerCase()}. Bodyweight work shows total reps.
      </p>
      {/* Lifts with too few weeks for a chart: one tidy row each, latest week on the right. */}
      {lifts.some((l) => liftChart(l).points.length < MIN_LIFT_WEEKS) ? (
        <ul className={styles.list}>
          {lifts.map((l) => {
            const c = liftChart(l);
            if (c.points.length >= MIN_LIFT_WEEKS) return null;
            return (
              <li key={l.exerciseId} className={styles.row}>
                <span className={styles.rowStatic}>
                  <span className={styles.rowMain}>{l.name}</span>
                  <span className={styles.rowSide}>{c.side}</span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {lifts.map((l) => {
        const c = liftChart(l);
        if (c.points.length < MIN_LIFT_WEEKS) return null;
        return (
          <div key={l.exerciseId}>
            <h3 className={styles.subTitle}>{l.name}</h3>
            <LineChart
              segments={splitAtGaps(c.points)}
              unit={c.unit}
              format={thousands}
              label={`${l.name} ${c.unit === "lb" ? "weight moved" : "reps"} per week`}
              emptyText=""
            />
          </div>
        );
      })}
    </>
  );
}

const latestOf = (points: Point[]) => points[points.length - 1]?.value;

function EnduranceSection({ training }: { training: TrainingProgress }) {
  const swim = latestOf(training.swimPace);
  const run = latestOf(training.runPace);
  return (
    <>
      <h3 className={styles.subTitle}>VO2 Max</h3>
      <LineChart
        segments={splitAtGaps(training.vo2max)}
        unit="ml/kg/min"
        label="VO2 max by week"
        emptyText="Log VO2 max weekly to see a trend"
        emptyHref="/log#weekly"
      />
      <h3 className={styles.subTitle}>WHOOP Age</h3>
      <LineChart
        segments={splitAtGaps(training.whoopAge)}
        unit="yr"
        label="WHOOP Age by week"
        emptyText="Log WHOOP Age weekly to see a trend"
        emptyHref="/log#weekly"
      />
      <h3 className={styles.subTitle}>Swim Pace</h3>
      <p className={styles.sub}>Seconds per 100 yd; lower is faster.{swim !== undefined ? ` Latest ${paceLabel(swim, "100 yd")}.` : ""}</p>
      <LineChart
        segments={splitAtGaps(training.swimPace)}
        unit="s/100 yd"
        label="Swim pace per session"
        emptyText="Log swims with distance to see pace"
        emptyHref="/log/cardio"
      />
      <h3 className={styles.subTitle}>Run Pace</h3>
      <p className={styles.sub}>Minutes per mile; lower is faster.{run !== undefined ? ` Latest ${paceLabel(run, "mi")}.` : ""}</p>
      <LineChart
        segments={splitAtGaps(training.runPace)}
        unit="/mi"
        format={minSec}
        label="Run pace per session"
        emptyText="Log runs with distance to see pace"
        emptyHref="/log/cardio"
      />
      <h3 className={styles.subTitle}>Bike Power</h3>
      <LineChart
        segments={splitAtGaps(training.bikeWatts)}
        unit="W"
        label="Bike average watts per session"
        emptyText="Log rides with average watts to see power"
        emptyHref="/log/cardio"
      />
    </>
  );
}

function AdherenceSection({ training }: { training: TrainingProgress }) {
  const weeks = training.adherence.slice(-ADHERENCE_WEEKS).reverse();
  if (weeks.length === 0) return <p className={styles.sub}>No planned sessions in this range yet.</p>;
  return (
    <ul className={styles.list}>
      {weeks.map((w) => (
        <li key={w.weekStart} className={styles.row}>
          <div className={styles.rowStatic}>
            <span className={styles.rowMain}>Week of {shortDate(w.weekStart)}</span>
            <span className={styles.rowSide}>
              {w.pct === null ? (
                "Nothing due yet"
              ) : (
                <>
                  {w.done}/{w.planned} done · {w.pct}%{w.missed ? ` · ${w.missed} missed` : ""}
                </>
              )}
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}
