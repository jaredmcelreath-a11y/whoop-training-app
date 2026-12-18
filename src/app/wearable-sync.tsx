"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { syncWearableAction } from "./sync-actions";
import styles from "./today.module.css";

/**
 * The "Last synced" line. When a sync is due it pulls the wearable in the background after the page is
 * shown, then refreshes the page so new recovery, sleep and workouts appear.
 */
export function WearableSync({ brand, label, due }: { brand: string; label: string; due: boolean }) {
  const router = useRouter();
  const started = useRef(false);
  const [state, setState] = useState<"idle" | "syncing" | "failed">(due ? "syncing" : "idle");

  useEffect(() => {
    if (!due || started.current) return;
    started.current = true;
    syncWearableAction()
      .then((r) => {
        if (r === "failed") setState("failed");
        else {
          setState("idle");
          if (r === "synced") router.refresh();
        }
      })
      .catch(() => setState("failed"));
  }, [due, router]);

  return (
    <p className={styles.sync} aria-live="polite">
      {state === "syncing" ? `Syncing ${brand}…` : label}
      {state === "failed" ? <span className={styles.syncFailed}> · Sync failed</span> : null}
    </p>
  );
}
