import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ExerciseCard } from "./exercise-card";

const card = (savedSets: number, plannedSets: number | null) =>
  renderToStaticMarkup(
    <ExerciseCard sessionId="s" exerciseId="e" name="Lat Pulldown" tag="Strength" savedSets={savedSets} plannedSets={plannedSets}>
      <p>rows</p>
    </ExerciseCard>,
  );

describe("ExerciseCard", () => {
  it("is open while planned sets are left", () => {
    const html = card(2, 3);
    expect(html).not.toContain("aria-expanded");
    expect(html).not.toContain("hidden=");
    expect(html).toContain("Done With Exercise");
  });
  it("is one closed line when the planned sets are saved", () => {
    const html = card(3, 3);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("hidden=");
    expect(html).toContain("3 of 3 sets");
  });
  it("never closes by itself without a plan", () => {
    expect(card(4, null)).not.toContain("aria-expanded");
  });
});
