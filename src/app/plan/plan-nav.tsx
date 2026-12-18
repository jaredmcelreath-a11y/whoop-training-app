import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { getDb } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { getEnv } from "@/lib/env";
import { getPlanSettings } from "@/lib/plan/settings";
import { visibility } from "@/lib/ui/visibility";
import { getWearable } from "@/lib/wearable";
import styles from "./plan.module.css";

const LINKS = [
  { key: "week", href: "/plan", label: "Week" },
  { key: "season", href: "/plan/season", label: "Season" },
  { key: "settings", href: "/plan/settings", label: "Settings" },
  { key: "library", href: "/plan/library", label: "Library" },
] as const;

/**
 * The Season link only where it applies (a triathlon plan). The header is in the static shell,
 * so the link shows while settings load and goes away on a fitness plan.
 */
async function SeasonGate({ children }: { children: ReactNode }) {
  if (!(await requireSession())) return children;
  const settings = await getPlanSettings(getDb(), new Date(), getEnv().OWNER_TZ);
  return visibility(settings.planKind, getWearable()).season ? children : null;
}

/** Header and sub-navigation shared by the Plan pages. */
export function PlanHeader({ active, title }: { active: (typeof LINKS)[number]["key"]; title: string }) {
  return (
    <header className={styles.header}>
      <h1 className={styles.title}>{title}</h1>
      <nav className={styles.subnav} aria-label="Plan sections">
        {LINKS.map((l) => {
          const link = (
            <Link
              key={l.key}
              href={l.href}
              className={l.key === active ? styles.subActive : styles.subLink}
              aria-current={l.key === active ? "page" : undefined}
            >
              {l.label}
            </Link>
          );
          return l.key === "season" ? (
            <Suspense key={l.key} fallback={link}>
              <SeasonGate>{link}</SeasonGate>
            </Suspense>
          ) : (
            link
          );
        })}
      </nav>
    </header>
  );
}
