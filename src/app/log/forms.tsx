"use client";

import { useActionState } from "react";
import { keepInputOnSubmit } from "@/components/keep-input";
import { logVo2, logWeight, logWhoopAge, type FormState } from "./actions";
import styles from "./log.module.css";

function Status({ state, pending }: { state: FormState; pending: boolean }) {
  if (pending) return null;
  if (state.error) {
    return (
      <p className={styles.error} role="alert">
        {state.error}
      </p>
    );
  }
  if (state.ok) {
    return (
      <p className={styles.saved} role="status">
        Saved
      </p>
    );
  }
  return null;
}

export function WeightForm() {
  const [state, action, pending] = useActionState(logWeight, {});
  return (
    <form
      key={state.savedAt ?? 0}
      action={action}
      onSubmit={keepInputOnSubmit(action)}
      className={styles.form}
    >
      <label className={styles.field}>
        <span className={styles.label}>Today&apos;s Weight (lb)</span>
        <input
          name="weightLb"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="165.2"
          className={styles.input}
          required
        />
      </label>
      <button type="submit" className={styles.primary} disabled={pending}>
        {pending ? "Saving…" : "Log Weight"}
      </button>
      <Status state={state} pending={pending} />
    </form>
  );
}

const READING = {
  vo2max: { action: logVo2, label: "VO2 Max", placeholder: "e.g. 48" },
  whoopAge: { action: logWhoopAge, label: "WHOOP Age", placeholder: "e.g. 27.4" },
} as const;

/** One WHOOP Healthspan number, saved for today on its own, so the other keeps its own date. */
export function ReadingForm({ metric }: { metric: keyof typeof READING }) {
  const r = READING[metric];
  const [state, action, pending] = useActionState(r.action, {});
  return (
    <form
      key={state.savedAt ?? 0}
      action={action}
      onSubmit={keepInputOnSubmit(action)}
      className={styles.form}
    >
      <label className={styles.field}>
        <span className={styles.label}>{r.label}, from the WHOOP app&apos;s Healthspan screen</span>
        <input
          name={metric}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder={r.placeholder}
          className={styles.input}
          required
        />
      </label>
      <button type="submit" className={styles.primary} disabled={pending}>
        {pending ? "Saving…" : `Save ${r.label}`}
      </button>
      <Status state={state} pending={pending} />
    </form>
  );
}
