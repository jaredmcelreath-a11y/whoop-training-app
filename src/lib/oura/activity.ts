import { and, desc, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { whoopRaw } from "@/db/schema";

/** One day of Oura activity: its 1-100 score, and active calories against Oura's daily goal. */
export type OuraActivity = { score: number | null; activeKcal: number | null; goalKcal: number | null };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Read from the raw daily_activity record each sync stores; null when Oura has none for `day`. */
export async function getOuraActivity(db: Db, day: string): Promise<OuraActivity | null> {
  const [row] = await db
    .select({ payload: whoopRaw.payload })
    .from(whoopRaw)
    .where(and(eq(whoopRaw.resource, "oura_activity"), sql`${whoopRaw.payload}->>'day' = ${day}`))
    .orderBy(desc(whoopRaw.fetchedAt))
    .limit(1);
  if (!row) return null;
  const p = row.payload as Record<string, unknown>;
  return { score: num(p.score), activeKcal: num(p.active_calories), goalKcal: num(p.target_calories) };
}
