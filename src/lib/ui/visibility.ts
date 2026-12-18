import type { PlanSettings } from "@/lib/plan/settings";
import type { Wearable } from "@/lib/wearable/types";

/** Which optional screen pieces a deployment shows. The owner's app (triathlon, WHOOP) shows all. */
export type Visibility = {
  /** Strain ring and strain target: the wearable has a strain score. */
  strain: boolean;
  /** Projected Finish card and /projection: a triathlon plan. */
  raceProjection: boolean;
  /** Season sub-nav and /plan/season: a triathlon plan. */
  season: boolean;
  /** Race date, long days, pool, half marathon and projection inputs: a triathlon plan. */
  raceSettings: boolean;
  /** Progress "Endurance" section (VO2 max, WHOOP Age, paces, power): a triathlon plan. */
  enduranceProgress: boolean;
  /** Log "This Week" VO2 max / WHOOP Age form, read off the WHOOP app: WHOOP only. */
  whoopWeekly: boolean;
};

export function visibility(planKind: PlanSettings["planKind"], wearable: Pick<Wearable, "id" | "hasStrain">): Visibility {
  const race = planKind === "triathlon";
  return {
    strain: wearable.hasStrain,
    raceProjection: race,
    season: race,
    raceSettings: race,
    enduranceProgress: race,
    whoopWeekly: wearable.id === "whoop",
  };
}
