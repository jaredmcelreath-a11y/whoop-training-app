/** Which exercise cards are open on the workout page (pure; the card component does the storing). */

import { z } from "zod";

/** The owner's own open or close, and whether the planned sets were all saved when they chose it. */
export type CardChoice = { open: boolean; setsDone: boolean };

/**
 * A card closes by itself when its planned sets are saved. A choice made by hand wins until that
 * changes: an extra set can be added to a reopened card, and an early finish stays closed.
 */
export function cardIsOpen(choice: CardChoice | undefined, setsDone: boolean): boolean {
  return choice && choice.setsDone === setsDone ? choice.open : !setsDone;
}

/** The closed card's line: "3 of 3 sets", "4 sets (1 extra)", "2 sets" without a plan, "Skipped". */
export function cardStatus(saved: number, planned: number | null): string {
  if (saved === 0) return "Skipped";
  const sets = (n: number) => (n === 1 ? "set" : "sets");
  if (planned === null) return `${saved} ${sets(saved)}`;
  if (saved > planned) return `${saved} sets (${saved - planned} extra)`;
  return `${saved} of ${planned} ${sets(planned)}`;
}

export function closeLabel(saved: number): string {
  return saved === 0 ? "Skip Exercise" : "Done With Exercise";
}

const Stored = z.object({
  sessionId: z.string(),
  cards: z.record(z.string(), z.object({ open: z.boolean(), setsDone: z.boolean() })),
});

/** This workout's choices by exercise id; none when the stored text is another workout's or damaged. */
export function parseCards(raw: string | null, sessionId: string): Record<string, CardChoice> {
  if (!raw) return {};
  try {
    const parsed = Stored.safeParse(JSON.parse(raw));
    return parsed.success && parsed.data.sessionId === sessionId ? parsed.data.cards : {};
  } catch {
    return {};
  }
}

/** The text to store after one choice. Only one workout is kept, so old ones don't pile up. */
export function withCard(raw: string | null, sessionId: string, exerciseId: string, choice: CardChoice): string {
  return JSON.stringify({ sessionId, cards: { ...parseCards(raw, sessionId), [exerciseId]: choice } });
}
