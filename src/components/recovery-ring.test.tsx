import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RecoveryRing } from "./recovery-ring";

describe("RecoveryRing label", () => {
  it("says Recovery by default", () => {
    expect(renderToStaticMarkup(<RecoveryRing score={72} band="green" pendingLabel="No Data" />)).toMatch(/aria-label="Recovery 72%/);
  });

  it("uses the wearable's name for the score", () => {
    expect(renderToStaticMarkup(<RecoveryRing score={72} band="green" pendingLabel="No Data" label="Readiness" />)).toMatch(/aria-label="Readiness 72%/);
    expect(renderToStaticMarkup(<RecoveryRing score={null} band={null} pendingLabel="No Data" label="Readiness" />)).toContain('aria-label="Readiness No Data"');
  });

  it("names the band with the score's name", () => {
    expect(renderToStaticMarkup(<RecoveryRing score={72} band="good" pendingLabel="No Data" />)).toContain(">High Recovery<");
    const her = renderToStaticMarkup(<RecoveryRing score={72} band="good" pendingLabel="No Data" label="Readiness" />);
    expect(her).toContain(">High Readiness<");
    expect(her).not.toContain("Recovery");
  });
});
