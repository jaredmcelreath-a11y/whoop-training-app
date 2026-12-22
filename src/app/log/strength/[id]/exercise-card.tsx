"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { Icon } from "@/components/icon";
import { cardIsOpen, cardStatus, closeLabel, parseCards, withCard } from "@/lib/log/exercise-cards";
import styles from "../strength.module.css";

const KEY = "workout-cards";
const listeners = new Set<() => void>();
/** Used instead of localStorage when the browser blocks it; lasts until the page is reloaded. */
let fallback: string | null = null;

function read(): string | null {
  try {
    return fallback ?? localStorage.getItem(KEY);
  } catch {
    return fallback;
  }
}

function write(text: string) {
  try {
    localStorage.setItem(KEY, text);
    fallback = null;
  } catch {
    fallback = text;
  }
  listeners.forEach((l) => l());
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => void listeners.delete(onChange);
}

/**
 * One exercise of a workout in progress. It closes to a single line when its planned sets are
 * saved or it is finished early; tapping the line opens it again to add or remove a set.
 */
export function ExerciseCard({
  sessionId,
  exerciseId,
  name,
  tag,
  savedSets,
  plannedSets,
  children,
}: {
  sessionId: string;
  exerciseId: string;
  name: string;
  tag: string | null;
  savedSets: number;
  plannedSets: number | null;
  children: ReactNode;
}) {
  const raw = useSyncExternalStore(subscribe, read, () => null);
  const setsDone = plannedSets !== null && savedSets >= plannedSets;
  const open = cardIsOpen(parseCards(raw, sessionId)[exerciseId], setsDone);
  const choose = (next: boolean) => write(withCard(read(), sessionId, exerciseId, { open: next, setsDone }));

  return (
    <section className={open ? styles.card : `${styles.card} ${styles.closedCard}`}>
      {open ? (
        <div className={styles.exHead}>
          <h2 className={styles.exName}>{name}</h2>
          {tag ? <span className={styles.exTag}>{tag}</span> : null}
        </div>
      ) : (
        <h2>
          <button type="button" className={styles.closedHead} aria-expanded="false" onClick={() => choose(true)}>
            {savedSets > 0 ? <Icon name="check" size={18} className={styles.closedCheck} /> : null}
            <span className={styles.closedName}>{name}</span>
            <span className={styles.closedStatus}>{cardStatus(savedSets, plannedSets)}</span>
          </button>
        </h2>
      )}
      {/* Hidden, not removed: a set still saving, or typed values, survive the close. */}
      <div hidden={!open}>
        {children}
        <button type="button" className={styles.closeCard} onClick={() => choose(false)}>
          {closeLabel(savedSets)}
        </button>
      </div>
    </section>
  );
}
