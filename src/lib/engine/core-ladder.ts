/**
 * The core block's three ladders of harder variations (core.progression). Each core day does one
 * rung of each; a session that hits the top of the range on every set earns the next rung.
 */
import { RULES } from "@/lib/engine/rules/catalog";

export type CoreLadderId = "front" | "deadBug" | "side";
export type CoreRung = { exercise: string; unit: "reps" | "seconds"; perSide: boolean };

const rung = (exercise: string, unit: CoreRung["unit"], perSide = false): CoreRung => ({ exercise, unit, perSide });

export const CORE_LADDERS: Record<CoreLadderId, CoreRung[]> = {
  front: [rung("Plank", "seconds"), rung("Long-Lever Plank", "seconds"), rung("Plank Shoulder Tap", "reps", true), rung("Body Saw", "reps")],
  deadBug: [rung("Dead Bug", "reps"), rung("Weighted Dead Bug", "reps"), rung("Hollow Body Hold", "seconds")],
  side: [rung("Side Plank", "seconds", true), rung("Side Plank Leg Raise", "seconds", true), rung("Side Plank Reach-Through", "reps", true)],
};

export const HOLD_EXERCISES: ReadonlySet<string> = new Set(
  Object.values(CORE_LADDERS)
    .flat()
    .filter((r) => r.unit === "seconds")
    .map((r) => r.exercise),
);

/** Reps rungs use strength.template's core reps; holds use its hold seconds. */
export function rungRange(r: CoreRung): [number, number] {
  const core = RULES["strength.template"].params.core;
  const range = r.unit === "seconds" ? core.holdSeconds : core.reps;
  return [range[0], range[1]];
}

type RungHistory = Map<string, { date: string; sets: { reps: number }[] } | null>;

/**
 * The ladder's current rung is the one logged most recently (a same-day tie goes to the harder
 * one), so logging an easier rung steps back down. It moves up when the last session logged at
 * least `sets` sets, each at the top of the range, unless `hold` (taper or recovery week).
 */
export function pickRung(
  ladder: CoreLadderId,
  history: RungHistory,
  opts: { hold: boolean; sets: number },
): { rung: CoreRung; index: number; movedUp: boolean } {
  const rungs = CORE_LADDERS[ladder];
  let index = 0;
  let latest: string | null = null;
  rungs.forEach((r, i) => {
    const h = history.get(r.exercise);
    if (h && (latest === null || h.date >= latest)) {
      latest = h.date;
      index = i;
    }
  });
  const last = history.get(rungs[index].exercise);
  const top = rungRange(rungs[index])[1];
  const earned = !!last && last.sets.length >= opts.sets && last.sets.every((s) => s.reps >= top);
  if (earned && !opts.hold && index < rungs.length - 1) return { rung: rungs[index + 1], index: index + 1, movedUp: true };
  return { rung: rungs[index], index, movedUp: false };
}
