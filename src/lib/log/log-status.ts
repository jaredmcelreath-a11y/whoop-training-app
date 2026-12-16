import { and, eq, gt } from "drizzle-orm";
import type { Db } from "@/db/client";
import { nutritionDays, weightEntries } from "@/db/schema";

/** What is still missing for a day: a weigh-in, and food synced with any calories. */
export async function missingLogs(db: Db, date: string): Promise<{ weight: boolean; food: boolean }> {
  const [w, f] = await Promise.all([
    db.select({ d: weightEntries.localDate }).from(weightEntries).where(eq(weightEntries.localDate, date)).limit(1),
    db
      .select({ d: nutritionDays.localDate })
      .from(nutritionDays)
      .where(and(eq(nutritionDays.localDate, date), gt(nutritionDays.kcal, 0)))
      .limit(1),
  ]);
  return { weight: w.length === 0, food: f.length === 0 };
}
