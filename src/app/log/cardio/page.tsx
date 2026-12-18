import Link from "next/link";
import { whoopPrefill } from "@/lib/log/log-boxes";
import { AppPage } from "@/components/ui/app-page";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { TabBar } from "@/components/tab-bar";
import { getDb } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { getPlanSettings } from "@/lib/plan/settings";
import { cardioParts, cardioWeeks, formatCardio, recentCardio } from "@/lib/log/cardio";
import { localDate, toZonedLocal } from "@/lib/log/dates";
import { ICON_FOR_KIND, Icon } from "@/components/icon";
import { formatWhoop } from "@/lib/log/link-whoop";
import { shortDate } from "@/lib/log/strength-view";
import { parseCardioKind, type CardioPageKind } from "@/lib/plan/today-view";
import base from "../strength/strength.module.css";
import { deleteCardioAction } from "./actions";
import { CardioForm, DeleteCardioButton } from "./cardio-form";
import styles from "./cardio.module.css";
import { PageSkeleton } from "@/components/ui/ui";
import { getWearable } from "@/lib/wearable";

/** Static shell; the form's default time and the recent list stream in. */
export default function CardioPage({ searchParams }: { searchParams: Promise<{ kind?: string | string[]; whoop?: string | string[] }> }) {
  return (
    <>
      <AppPage>
        <header className={base.header}>
          <Link href="/log" className={base.back}>
            ‹ Log
          </Link>
          <h1 className={base.title}>Cardio</h1>
        </header>
        <Suspense fallback={<PageSkeleton cards={[5, 4]} />}>
          <CardioContent searchParams={searchParams} />
        </Suspense>
      </AppPage>
      <TabBar active="log" />
    </>
  );
}

async function CardioContent({ searchParams }: { searchParams: Promise<{ kind?: string | string[]; whoop?: string | string[] }> }) {
  if (!(await requireSession())) redirect("/login");
  const sp = await searchParams;
  const asked = sp.kind === undefined ? null : parseCardioKind(sp.kind);
  const db = getDb();
  const tz = getEnv().OWNER_TZ;
  // "Add Details" from Log: start time and length come from the WHOOP workout; saving links it.
  const [entries, prefill, settings] = await Promise.all([
    recentCardio(db, 10),
    whoopPrefill(db, typeof sp.whoop === "string" ? sp.whoop : undefined),
    getPlanSettings(db, new Date(), tz),
  ]);

  // A fitness plan logs incline walks and Stairmaster too; the triathlon form is unchanged.
  const kinds: CardioPageKind[] =
    settings.planKind === "fitness" ? ["incline_walk", "stairmaster", "run", "bike", "swim"] : ["run", "bike", "swim"];

  return (
    <>
      <section className={base.card}>
        <h2 className={base.cardTitle}>New Session</h2>
        <CardioForm
          initialKind={asked !== null && kinds.includes(asked) ? asked : kinds[0]}
          kinds={kinds}
          defaultStart={toZonedLocal(prefill?.start ?? new Date(), tz)}
          defaultDurationMin={prefill?.durationMin}
          askPain={settings.painMonitoring}
        />
      </section>
      <section className={base.card}>
        <h2 className={base.cardTitle}>Recent</h2>
        {entries.length ? (
          cardioWeeks(entries, localDate(new Date(), tz)).map((g) => (
            <div key={g.label} className={styles.week}>
              <h3 className={styles.weekLabel}>{g.label}</h3>
              <ul className={base.recent}>
                {g.rows.map((e) => {
                  const text = formatCardio(e);
                  const { title, stats } = cardioParts(e);
                  return (
                    <li key={e.id} className={styles.item}>
                      <span className={styles.itemDate}>{shortDate(e.localDate)}</span>
                      <Icon name={ICON_FOR_KIND[e.kind]} size={18} className={styles.itemIcon} />
                      <span className={styles.itemText}>
                        <span className={styles.itemTitle}>{title}</span>
                        <span className={styles.itemStats}>{stats}</span>
                        {e.whoop ? <span className={styles.itemWhoop}>{formatWhoop(e.whoop, getWearable().label)}</span> : null}
                      </span>
                      <form action={deleteCardioAction.bind(null, e.id)} className={styles.itemForm}>
                        <DeleteCardioButton label={`${shortDate(e.localDate)} ${text}`} />
                      </form>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        ) : (
          <p className={base.sub}>No cardio yet.</p>
        )}
      </section>
    </>
  );
}
