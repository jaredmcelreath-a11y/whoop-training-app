import { AppPage } from "@/components/ui/app-page";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getDb } from "@/db/client";
import { connectCopy, getWearable } from "@/lib/wearable";
import { ThemePicker } from "@/components/theme-picker";
import { requireSession } from "@/lib/auth/session";
import { DisconnectButton } from "./disconnect-button";
import styles from "./settings.module.css";
import { PageSkeleton } from "@/components/ui/ui";

export default function SettingsPage() {
  return (
    <AppPage>
      <Link href="/" className={styles.back}>
        ← Today
      </Link>
      <h1 className={styles.title}>Settings</h1>
      <section className={styles.card}>
        <h2 className={styles.cardTitle}>Theme</h2>
        <ThemePicker />
      </section>
      <Suspense fallback={<PageSkeleton />}>
        <WearableSection />
      </Suspense>
      <Link href="/settings/nutrition" className={styles.primary}>
        Nutrition Settings
      </Link>
    </AppPage>
  );
}

async function WearableSection() {
  if (!(await requireSession())) redirect("/login");
  const wearable = getWearable();
  const conn = await wearable.connectionStatus(getDb());
  const copy = connectCopy(wearable, conn);

  const status = conn === "none" ? "Not connected" : conn === "connected" ? "Connected" : "Needs reconnect";
  return (
    <section className={styles.card}>
      <h2 className={styles.cardTitle}>{wearable.label}</h2>
      <p className={styles.sub}>Status: {status}</p>
      {copy ? (
        <a href={wearable.connectPath} className={styles.primary}>
          {copy.button}
        </a>
      ) : null}
      {conn === "none" ? null : <DisconnectButton label={wearable.label} />}
    </section>
  );
}
