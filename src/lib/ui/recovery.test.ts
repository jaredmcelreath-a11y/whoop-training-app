import { describe, expect, it } from "vitest";
import { recoveryBand } from "./recovery";

describe("recoveryBand", () => {
  it("keeps WHOOP's bands by default", () => {
    expect(recoveryBand(67)).toBe("good");
    expect(recoveryBand(66)).toBe("caution");
    expect(recoveryBand(34)).toBe("caution");
    expect(recoveryBand(33)).toBe("low");
    expect(recoveryBand(null)).toBeNull();
  });

  it("uses Oura's bands for Oura", () => {
    expect(recoveryBand(70, "oura")).toBe("good");
    expect(recoveryBand(69, "oura")).toBe("caution");
    expect(recoveryBand(60, "oura")).toBe("caution");
    expect(recoveryBand(59, "oura")).toBe("low");
  });
});
