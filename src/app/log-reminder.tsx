import Link from "next/link";
import { Cap, Card } from "@/components/ui/ui";
import type { Db } from "@/db/client";
import { missingLogs } from "@/lib/log/log-status";
import styles from "./today.module.css";
import { appConfig, foodAppLabel } from "@/lib/app-config";

/**
 * "Still to Log Today": today's weigh-in and food until both are in. The burn estimate only
 * recalibrates with 10 of 14 days that have both, so a gap here leaves the calorie target stale.
 */
export async function LogReminder({ db, date }: { db: Db; date: string }) {
  let missing: { weight: boolean; food: boolean };
  try {
    missing = await missingLogs(db, date);
  } catch (err) {
    // A reminder is a nudge; a failed read must never break Today.
    console.error("missingLogs failed:", err);
    return null;
  }
  if (!missing.weight && !missing.food) return null;
  return (
    <Card>
      <Cap>Still to Log Today</Cap>
      <ul className={styles.todoList}>
        {missing.weight ? (
          <li>
            <Link href="/log#weight" className={styles.todoLink}>
              <span>Weight</span>
              <span className={styles.todoHint}>Log it ›</span>
            </Link>
          </li>
        ) : null}
        {missing.food ? (
          <li>
            <Link href="/settings/nutrition/shortcut" className={styles.todoLink}>
              <span>Food</span>
              <span className={styles.todoHint}>Log in {foodAppLabel(appConfig().foodApp)}; it syncs from Apple Health ›</span>
            </Link>
          </li>
        ) : null}
      </ul>
      <p className={styles.small}>Your calorie target adjusts once 10 of the last 14 days have both.</p>
    </Card>
  );
}
