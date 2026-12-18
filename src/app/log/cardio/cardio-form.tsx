"use client";

import { useActionState, useState } from "react";
import { keepInputOnSubmit } from "@/components/keep-input";
import { PAIN_AREAS } from "@/lib/log/validate";
import type { CardioPageKind } from "@/lib/plan/today-view";
import base from "../strength/strength.module.css";
import { logAfterRunPain, logCardio, type AfterRunState, type CardioState } from "./actions";
import styles from "./cardio.module.css";

type Kind = CardioPageKind;
const LABEL: Record<Kind, string> = { run: "Run", bike: "Bike", swim: "Swim", incline_walk: "Incline walk", stairmaster: "Stairmaster" };
const UNITS: Record<Kind, string[]> = {
  run: ["mi", "km"],
  bike: ["mi", "km"],
  swim: ["yd", "m", "ft", "mi"],
  incline_walk: ["mi", "km"],
  stairmaster: ["mi"],
};
const TRIATHLON_KINDS: Kind[] = ["run", "bike", "swim"];

function Status({ state, pending }: { state: { ok?: true; error?: string }; pending: boolean }) {
  if (pending) return null;
  if (state.error) {
    return (
      <p className={base.error} role="alert">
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

/** `defaultStart` is "now" in OWNER_TZ as a datetime-local value, minted by the server page. */
export function CardioForm({
  defaultStart,
  initialKind = "run",
  defaultDurationMin,
  askPain = true,
  kinds = TRIATHLON_KINDS,
}: {
  defaultStart: string;
  initialKind?: Kind;
  /** The kinds offered, in order; a fitness plan adds incline walk and Stairmaster first. */
  kinds?: Kind[];
  defaultDurationMin?: number;
  /** Plan Settings pain monitoring: off skips the after-run pain question. */
  askPain?: boolean;
}) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [unit, setUnit] = useState(UNITS[initialKind][0]);
  // Treadmill (run) or stationary bike: incline and watts only make sense indoors.
  const [indoor, setIndoor] = useState(initialKind === "run");
  const [state, action, pending] = useActionState<CardioState, FormData>(logCardio, {});

  return (
    <>
      {/* Remounts after a save so the fields clear; kind and unit live above it and stay. */}
      <form
        key={state.savedAt ?? 0}
        action={action}
        onSubmit={keepInputOnSubmit(action)}
        className={styles.form}
      >
        <fieldset className={styles.segmented}>
          <legend className={base.srOnly}>Kind</legend>
          {kinds.map((kind_) => ({ kind: kind_, label: LABEL[kind_] })).map((k) => (
            <label key={k.kind} className={styles.segment}>
              <input
                type="radio"
                name="kind"
                value={k.kind}
                checked={kind === k.kind}
                onChange={() => {
                  setKind(k.kind);
                  setUnit(UNITS[k.kind][0]);
                  setIndoor(k.kind === "run");
                }}
              />
              {k.label}
            </label>
          ))}
        </fieldset>

        <label className={styles.field}>
          <span className={styles.label}>Start</span>
          <input
            name="startedAt"
            type="datetime-local"
            defaultValue={defaultStart}
            className={base.input}
            required
          />
        </label>

        {/* Duration, distance and unit on one line. */}
        <div className={styles.row3}>
          <label className={styles.field}>
            <span className={styles.label}>Duration (min)</span>
            <input
              name="durationMin"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="30"
              defaultValue={defaultDurationMin ?? ""}
              className={base.input}
              required
            />
          </label>
          {kind === "stairmaster" ? null : (
            <>
              <label className={styles.field}>
                <span className={styles.label}>Distance</span>
                <input
                  name="distance"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={kind === "swim" ? "1500" : "3.1"}
                  className={base.input}
                />
              </label>
              <label className={styles.field}>
                <span className={styles.label}>Unit</span>
                <select
                  name="unit"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className={base.select}
                >
                  {UNITS[kind].map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>

        {kind === "swim" ? (
          <label className={styles.check}>
            <input type="checkbox" name="nonstop" />
            Swam it nonstop (no breaks)
          </label>
        ) : null}

        {kind === "run" || kind === "bike" ? (
          <label className={styles.check}>
            <input type="checkbox" name="indoor" checked={indoor} onChange={(e) => setIndoor(e.target.checked)} />
            {kind === "run" ? "Treadmill (indoor)" : "Stationary bike (indoor)"}
          </label>
        ) : null}

        {kind === "bike" && indoor ? (
          <label className={styles.field}>
            <span className={styles.label}>Avg Watts</span>
            <input
              name="avgWatts"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="145"
              className={base.input}
            />
          </label>
        ) : null}
        {(kind === "run" && indoor) || kind === "incline_walk" ? (
          <label className={styles.field}>
            <span className={styles.label}>Incline (%)</span>
            <input
              name="inclinePct"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="1"
              className={base.input}
            />
          </label>
        ) : null}

        <label className={styles.field}>
          <span className={styles.label}>Notes</span>
          <input
            name="notes"
            type="text"
            maxLength={500}
            autoComplete="off"
            className={base.input}
          />
        </label>

        <button type="submit" className={base.primary} disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </button>
        <Status state={state} pending={pending} />
      </form>
      {askPain && state.runId && !pending ? <AfterRunPrompt key={state.runId} runId={state.runId} /> : null}
    </>
  );
}

/** One step after a run: knee, ankle and shin, each 0-10 or skip (the default). */
function AfterRunPrompt({ runId }: { runId: string }) {
  const [dismissed, setDismissed] = useState(false);
  const [state, action, pending] = useActionState<AfterRunState, FormData>(
    logAfterRunPain.bind(null, runId),
    {},
  );
  if (dismissed) return null;
  if (state.ok) {
    return (
      <p className={styles.saved} role="status">
        {state.count
          ? `Pain logged for ${state.count} area${state.count > 1 ? "s" : ""}.`
          : "Skipped."}
      </p>
    );
  }
  return (
    <form
      action={action}
      onSubmit={keepInputOnSubmit(action)}
      className={`${styles.form} ${styles.prompt}`}
      aria-label="After-run pain"
    >
      <p className={styles.promptTitle}>How do your knee, ankle and shin feel? (0–10)</p>
      {PAIN_AREAS.map((area) => (
        <label key={area} className={styles.areaRow}>
          <span className={styles.areaName}>{area}</span>
          <select name={`score_${area}`} defaultValue="skip" className={base.select}>
            <option value="skip">Skip</option>
            {Array.from({ length: 11 }, (_, n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      ))}
      <div className={base.inline}>
        <button type="submit" className={base.primary} disabled={pending}>
          {pending ? "Saving…" : "Log Pain"}
        </button>
        <button type="button" className={base.secondary} onClick={() => setDismissed(true)}>
          Not Now
        </button>
      </div>
      <Status state={state} pending={pending} />
    </form>
  );
}

/** Wraps a delete form's submit button in a native confirm. */
export function DeleteCardioButton({ label }: { label: string }) {
  return (
    <button
      type="submit"
      className={base.remove}
      aria-label={`Delete ${label}`}
      onClick={(e) => {
        if (!window.confirm(`Delete “${label}”?`)) e.preventDefault();
      }}
    >
      ×
    </button>
  );
}
