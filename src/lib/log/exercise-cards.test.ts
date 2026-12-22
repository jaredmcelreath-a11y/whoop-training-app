import { describe, expect, it } from "vitest";
import { cardIsOpen, cardStatus, closeLabel, parseCards, withCard } from "./exercise-cards";

describe("cardIsOpen", () => {
  it("closes by itself once the planned sets are saved", () => {
    expect(cardIsOpen(undefined, false)).toBe(true);
    expect(cardIsOpen(undefined, true)).toBe(false);
  });
  it("stays closed when finished early, and open when reopened for an extra set", () => {
    expect(cardIsOpen({ open: false, setsDone: false }, false)).toBe(false);
    expect(cardIsOpen({ open: true, setsDone: true }, true)).toBe(true);
  });
  it("still closes by itself after an early finish was reopened and the rest was done", () => {
    expect(cardIsOpen({ open: true, setsDone: false }, true)).toBe(false);
  });
  it("opens again when a set is removed from a card closed at the full count", () => {
    expect(cardIsOpen({ open: false, setsDone: true }, false)).toBe(true);
  });
});

describe("cardStatus", () => {
  it("counts against the plan, and plainly past it or without one", () => {
    expect(cardStatus(3, 3)).toBe("3 of 3 sets");
    expect(cardStatus(2, 3)).toBe("2 of 3 sets");
    expect(cardStatus(1, 1)).toBe("1 of 1 set");
    expect(cardStatus(4, 3)).toBe("4 sets (1 extra)");
    expect(cardStatus(2, null)).toBe("2 sets");
    expect(cardStatus(1, null)).toBe("1 set");
    expect(cardStatus(0, 3)).toBe("Skipped");
  });
});

describe("closeLabel", () => {
  it("skips with nothing saved, finishes otherwise", () => {
    expect(closeLabel(0)).toBe("Skip Exercise");
    expect(closeLabel(1)).toBe("Done With Exercise");
  });
});

describe("saved card choices", () => {
  it("round-trips one workout's choices", () => {
    const raw = withCard(withCard(null, "s1", "a", { open: false, setsDone: false }), "s1", "b", { open: true, setsDone: true });
    expect(parseCards(raw, "s1")).toEqual({ a: { open: false, setsDone: false }, b: { open: true, setsDone: true } });
  });
  it("ignores another workout's choices and replaces them on the next write", () => {
    const raw = withCard(null, "s1", "a", { open: false, setsDone: false });
    expect(parseCards(raw, "s2")).toEqual({});
    expect(parseCards(withCard(raw, "s2", "b", { open: true, setsDone: true }), "s1")).toEqual({});
  });
  it("reads damaged data as no choices", () => {
    for (const raw of [null, "", "{", "null", "[]", '{"sessionId":"s1","cards":{"a":1}}']) expect(parseCards(raw, "s1")).toEqual({});
  });
});
