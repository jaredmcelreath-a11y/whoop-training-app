"use client";

import { useState, type ReactNode } from "react";
import styles from "./today.module.css";

/**
 * The session's action row: the log button, then toggles (What Changed, Why) that stay in place
 * and open their panel below the whole row. One panel at a time.
 */
export function SessionActions({ log, panels }: { log: ReactNode; panels: { label: string; content: ReactNode }[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const shown = panels.find((p) => p.label === open);
  if (!log && panels.length === 0) return null;
  return (
    <>
      <div className={styles.actions}>
        {log}
        {panels.map((p) => (
          <button
            key={p.label}
            type="button"
            className={styles.moreSummary}
            aria-expanded={open === p.label}
            data-open={open === p.label ? "true" : undefined}
            onClick={() => setOpen(open === p.label ? null : p.label)}
          >
            {p.label}
          </button>
        ))}
      </div>
      {shown ? <div className={styles.morePanel}>{shown.content}</div> : null}
    </>
  );
}
