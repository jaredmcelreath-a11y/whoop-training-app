import { colorRuleId } from "@/lib/engine/readiness";
import { RULES } from "@/lib/engine/rules/catalog";
import type { WearableId } from "@/lib/wearable/types";

export type Band = "good" | "caution" | "low";

/** The wearable's recovery bands (WHOOP: 67+ / 34–66 / below 34), from the color rule's params. */
export function recoveryBand(score: number | null, w: WearableId = "whoop"): Band | null {
  if (score === null || !Number.isFinite(score)) return null;
  const { green, yellow } = RULES[colorRuleId(w)].params;
  if (score >= green) return "good";
  if (score >= yellow) return "caution";
  return "low";
}

/** Neutral words for each band, so the color is never the only signal. */
export const BAND_LABEL: Record<Band, string> = {
  good: "High Recovery",
  caution: "Moderate Recovery",
  low: "Low Recovery",
};
