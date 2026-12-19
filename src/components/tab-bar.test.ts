import { describe, expect, it } from "vitest";
import { TABS } from "./tab-bar";

describe("TABS", () => {
  it("has no Day tab on either app", () => {
    expect(TABS.map((t) => t.key)).toEqual(["today", "plan", "log", "progress"]);
  });
});
