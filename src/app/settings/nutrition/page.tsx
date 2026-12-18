import { headers } from "next/headers";
import { AppPage } from "@/components/ui/app-page";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { TabBar } from "@/components/tab-bar";
import { getDb } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { ingestUrl, maskToken } from "@/lib/nutrition/form";
import { getNutritionSettings } from "@/lib/nutrition/settings";
import { NutritionSettingsForm } from "./form";
import { RULES } from "@/lib/engine/rules/catalog";
import { IngestSection } from "./ingest-section";
import styles from "./nutrition.module.css";
import { PageSkeleton } from "@/components/ui/ui";
import { appConfig, foodAppLabel } from "@/lib/app-config";

/** Static shell; the settings (session + DB read) stream in. */
export default function NutritionSettingsPage() {
  return (
    <>
      <AppPage>
        <Link href="/settings" className={styles.back}>
          ← Settings
        </Link>
        <h1 className={styles.title}>Nutrition</h1>
        <Suspense fallback={<PageSkeleton />}>
          <Content />
        </Suspense>
      </AppPage>
      <TabBar active="log" />
    </>
  );
}

async function Content() {
  if (!(await requireSession())) redirect("/login");
  const settings = await getNutritionSettings(getDb());
  // Only the masked form is rendered; the full token is fetched by a server action on tap.
  const masked = maskToken(getEnv().INGEST_TOKEN);
  const url = ingestUrl(await headers());
  return (
    <>
      <NutritionSettingsForm
        settings={settings}
        losePct={RULES["nutrition.loseRate"].params.pctBodyweightPerWeek}
        foodLabel={foodAppLabel(appConfig().foodApp)}
      />
      <IngestSection masked={masked} url={url} foodLabel={foodAppLabel(appConfig().foodApp)} />
      <p className={styles.disclaimer}>
        Not medical advice. Reference intakes are published population figures. For supplements, lab results or any
        health condition, talk to your doctor or a registered dietitian.
      </p>
    </>
  );
}
