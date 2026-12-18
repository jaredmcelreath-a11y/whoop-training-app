import { describe, expect, it } from "vitest";
import { appConfig, foodAppLabel } from "./app-config";

describe("appConfig", () => {
  it("defaults to WHOOP, Seventy3 and no accent override", () => {
    expect(appConfig({})).toEqual({ wearable: "whoop", name: "Seventy3", accent: null, foodApp: "cronometer" });
  });

  it("reads oura, a name and a hex accent", () => {
    expect(appConfig({ WEARABLE: "oura", APP_NAME: "Daily", APP_ACCENT: "#ff88aa" })).toEqual({
      wearable: "oura",
      name: "Daily",
      accent: "#ff88aa",
      foodApp: "cronometer",
    });
  });

  it("rejects an unknown wearable, naming the variable", () => {
    expect(() => appConfig({ WEARABLE: "Whoop" })).toThrowError(/WEARABLE/);
    expect(() => appConfig({ WEARABLE: "oura2" })).toThrowError(/WEARABLE/);
  });

  it("accepts only #rrggbb accents", () => {
    for (const bad of ["red", "#fff", "red;}body{display:none", "#12345g"]) {
      expect(() => appConfig({ APP_ACCENT: bad })).toThrowError(/APP_ACCENT/);
    }
  });

  it("rejects an empty or over-30-character name", () => {
    expect(() => appConfig({ APP_NAME: "" })).toThrowError(/APP_NAME/);
    expect(() => appConfig({ APP_NAME: "x".repeat(31) })).toThrowError(/APP_NAME/);
  });
});

describe("food app", () => {
  it("defaults to Cronometer", () => {
    expect(appConfig({}).foodApp).toBe("cronometer");
    expect(foodAppLabel("cronometer")).toBe("Cronometer");
  });

  it("reads MyFitnessPal", () => {
    expect(appConfig({ FOOD_APP: "myfitnesspal" }).foodApp).toBe("myfitnesspal");
    expect(foodAppLabel("myfitnesspal")).toBe("MyFitnessPal");
  });

  it("a typo fails with the variable's name", () => {
    expect(() => appConfig({ FOOD_APP: "mfp" })).toThrowError(/FOOD_APP/);
  });
});
