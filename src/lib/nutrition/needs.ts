/** The setup items getDayNutrition can list in `needs`; the Today card links each one to its fix. */
import { RULES } from "@/lib/engine/rules/catalog";

export const NEED = {
  weight: "Log a weight",
  scan: "Add a body scan for lean mass",
  loseScan: "Add a body scan for lean mass: without one the safety floor cuts most of your lose deficit",
  gainWeight: "Log your weight to track the gain goal",
  gainStart: "Weigh in from your season start, or set a gain start weight, to track the gain goal",
  burn: `Sync at least ${RULES["nutrition.initialTdee"].params.whoopDaysMin} days of WHOOP data or add a body scan with BMR to estimate your burn`,
  burnOura: `Sync at least ${RULES["nutrition.initialTdee"].params.whoopDaysMin} days of Oura data or add a body scan with BMR to estimate your burn`,
  profile: "Set your reference-intake profile",
} as const;

export type Need = (typeof NEED)[keyof typeof NEED];
