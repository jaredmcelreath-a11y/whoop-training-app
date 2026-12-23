import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActivityRing } from "./activity-ring";

const html = (a: Parameters<typeof ActivityRing>[0]["activity"]) => renderToStaticMarkup(<ActivityRing activity={a} />);

describe("ActivityRing", () => {
  it("shows the score with active calories against the goal", () => {
    const h = html({ score: 82, activeKcal: 210, goalKcal: 400 });
    expect(h).toContain('aria-label="Activity 82%"');
    expect(h).toContain("210 / 400 cal");
  });
  it("shows calories alone when there is no goal", () => {
    expect(html({ score: 82, activeKcal: 210, goalKcal: null })).toContain(">210 cal<");
  });
  it("is pending until Oura scores the day", () => {
    const h = html({ score: null, activeKcal: 35, goalKcal: 400 });
    expect(h).toContain('aria-label="Activity Pending"');
    expect(h).toContain("35 / 400 cal");
  });
  it("says No Data without a record", () => {
    const h = html(null);
    expect(h).toContain('aria-label="Activity No Data"');
    expect(h).not.toContain("cal<");
  });
});
