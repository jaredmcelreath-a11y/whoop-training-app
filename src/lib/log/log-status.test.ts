import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "@/db/test-db";
import { nutritionDays, weightEntries } from "@/db/schema";
import { missingLogs } from "./log-status";

let db: Db;
const DAY = "2026-12-16";

beforeAll(async () => {
  db = await createTestDb();
});

beforeEach(async () => {
  await db.delete(weightEntries);
  await db.delete(nutritionDays);
});

describe("missingLogs", () => {
  it("both missing on an empty day", async () => {
    expect(await missingLogs(db, DAY)).toEqual({ weight: true, food: true });
  });

  it("a weigh-in and food with calories that day count; other days and zero-calorie rows do not", async () => {
    await db.insert(weightEntries).values({ localDate: "2026-12-15", weightLb: 145 });
    await db.insert(nutritionDays).values({ localDate: DAY, sentAt: new Date(), source: "test", kcal: 0 });
    expect(await missingLogs(db, DAY)).toEqual({ weight: true, food: true });
    await db.insert(weightEntries).values({ localDate: DAY, weightLb: 145 });
    await db.update(nutritionDays).set({ kcal: 900 });
    expect(await missingLogs(db, DAY)).toEqual({ weight: false, food: false });
  });
});
