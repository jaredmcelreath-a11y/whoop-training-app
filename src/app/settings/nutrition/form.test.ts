import { describe, expect, it } from "vitest";
import { waterOptions } from "./form";

describe("water source options", () => {
  it("name her food app", () => {
    const opts = waterOptions("MyFitnessPal");
    expect(opts.find((o) => o.value === "cronometer")?.label).toBe("Count water from MyFitnessPal");
    expect(opts.some((o) => `${o.label} ${o.text}`.includes("Cronometer"))).toBe(false);
  });

  it("are unchanged for Cronometer", () => {
    expect(waterOptions("Cronometer").slice(0, 2)).toEqual([
      { value: "app", label: "Count water from this app", text: "Use the +16 oz taps here. Water Cronometer writes to Apple Health is ignored." },
      { value: "cronometer", label: "Count water from Cronometer", text: "Use the water you log in Cronometer. Taps in this app are ignored." },
    ]);
  });
});
