import { describe, expect, it } from "vitest";
import { tabsFor } from "./tab-bar";

describe("tabsFor", () => {
  it("the owner's app keeps all five tabs", () => {
    expect(tabsFor("whoop").map((t) => t.key)).toEqual(["today", "day", "plan", "log", "progress"]);
  });

  it("her app has no Day tab", () => {
    expect(tabsFor("oura").map((t) => t.key)).toEqual(["today", "plan", "log", "progress"]);
  });
});
