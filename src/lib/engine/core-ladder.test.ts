import { describe, expect, it } from "vitest";
import { CORE_LADDERS, HOLD_EXERCISES, pickRung, rungRange } from "./core-ladder";

type H = Map<string, { date: string; sets: { reps: number }[] } | null>;
const h = (entries: [string, string, number[]][]): H =>
  new Map(entries.map(([name, date, reps]) => [name, { date, sets: reps.map((r) => ({ reps: r })) }]));
const OPTS = { hold: false, sets: 2 };

describe("CORE_LADDERS", () => {
  it("has the three ladders in order", () => {
    expect(Object.fromEntries(Object.entries(CORE_LADDERS).map(([k, v]) => [k, v.map((r) => r.exercise)]))).toEqual({
      front: ["Plank", "Long-Lever Plank", "Plank Shoulder Tap", "Body Saw"],
      deadBug: ["Dead Bug", "Weighted Dead Bug", "Hollow Body Hold"],
      side: ["Side Plank", "Side Plank Leg Raise", "Side Plank Reach-Through"],
    });
  });

  it("holds are in seconds, the rest in reps", () => {
    expect([...HOLD_EXERCISES].sort()).toEqual(["Hollow Body Hold", "Long-Lever Plank", "Plank", "Side Plank", "Side Plank Leg Raise"]);
    expect(rungRange(CORE_LADDERS.front[0])).toEqual([20, 40]);
    expect(rungRange(CORE_LADDERS.deadBug[0])).toEqual([8, 12]);
  });
});

describe("pickRung", () => {
  it("starts at the first rung with no history", () => {
    expect(pickRung("front", new Map(), OPTS)).toMatchObject({ index: 0, movedUp: false });
  });

  it("moves up once every set hit the top", () => {
    const p = pickRung("front", h([["Plank", "2026-12-14", [40, 40]]]), OPTS);
    expect(p).toMatchObject({ index: 1, movedUp: true });
    expect(p.rung.exercise).toBe("Long-Lever Plank");
  });

  it("stays when a set fell short", () => {
    expect(pickRung("front", h([["Plank", "2026-12-14", [40, 35]]]), OPTS)).toMatchObject({ index: 0, movedUp: false });
  });

  it("stays when fewer sets than planned were logged", () => {
    expect(pickRung("front", h([["Plank", "2026-12-14", [40]]]), OPTS)).toMatchObject({ index: 0, movedUp: false });
  });

  it("the most recently logged rung is current", () => {
    const up = h([["Plank", "2026-12-01", [40, 40]], ["Long-Lever Plank", "2026-12-08", [25, 22]]]);
    expect(pickRung("front", up, OPTS)).toMatchObject({ index: 1, movedUp: false });
    const back = h([["Long-Lever Plank", "2026-12-08", [25, 22]], ["Plank", "2026-12-10", [30, 30]]]);
    expect(pickRung("front", back, OPTS)).toMatchObject({ index: 0, movedUp: false });
  });

  it("two rungs on the same day: the higher one counts", () => {
    const same = h([["Plank", "2026-12-08", [30, 30]], ["Long-Lever Plank", "2026-12-08", [25, 22]]]);
    expect(pickRung("front", same, OPTS)).toMatchObject({ index: 1, movedUp: false });
  });

  it("holds the rung when told to", () => {
    expect(pickRung("front", h([["Plank", "2026-12-14", [40, 40]]]), { hold: true, sets: 2 })).toMatchObject({ index: 0, movedUp: false });
  });

  it("stays on the top rung", () => {
    expect(pickRung("front", h([["Body Saw", "2026-12-14", [12, 12]]]), OPTS)).toMatchObject({ index: 3, movedUp: false });
  });
});
