import { describe, expect, it } from "vitest";
import { connectCopy, getWearable } from "./index";

describe("getWearable", () => {
  it("defaults to WHOOP with today's labels", () => {
    const w = getWearable("whoop");
    expect([w.id, w.label, w.recoveryLabel, w.hasStrain, w.syncKey, w.connectPath]).toEqual([
      "whoop",
      "WHOOP",
      "Recovery",
      true,
      "whoop",
      "/api/whoop/connect",
    ]);
  });

  it("has Oura with its own labels and copy", () => {
    const w = getWearable("oura");
    expect([w.id, w.label, w.recoveryLabel, w.hasStrain, w.syncKey, w.connectPath]).toEqual([
      "oura",
      "Oura",
      "Readiness",
      false,
      "oura",
      "/api/oura/connect",
    ]);
    expect(connectCopy(w, "none")).toEqual({
      message: "Connect Oura to see your readiness, sleep and activity.",
      button: "Connect Oura",
    });
  });

  it("keeps today's banner copy for WHOOP", () => {
    const w = getWearable("whoop");
    expect(connectCopy(w, "connected")).toBeNull();
    expect(connectCopy(w, "none")).toEqual({
      message: "Connect WHOOP to see your recovery, sleep and strain.",
      button: "Connect WHOOP",
    });
    expect(connectCopy(w, "needs_reconnect")).toEqual({
      message: "WHOOP stopped accepting this app's access. Reconnect to keep syncing.",
      button: "Reconnect WHOOP",
    });
  });
});
