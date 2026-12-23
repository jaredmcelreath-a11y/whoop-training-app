import { MiniRing } from "@/components/mini-ring";
import type { OuraActivity } from "@/lib/oura/activity";
import styles from "./today.module.css";

/** Oura's activity score, where the owner's app has Strain. */
export function ActivityRing({ activity }: { activity: OuraActivity | null }) {
  const score = activity?.score ?? null;
  const active = activity?.activeKcal ?? null;
  const goal = activity?.goalKcal ?? null;
  return (
    <div className={styles.miniRing}>
      <MiniRing
        label="Activity"
        value={score}
        max={100}
        display={score === null ? "" : `${Math.round(score)}%`}
        tone="activity"
        band={null}
        pendingLabel={activity ? "Pending" : "No Data"}
      />
      <p className={styles.ringCap}>Activity</p>
      {active === null ? null : (
        <p className={styles.ringSub}>{`${Math.round(active)}${goal === null ? "" : ` / ${Math.round(goal)}`} cal`}</p>
      )}
    </div>
  );
}
