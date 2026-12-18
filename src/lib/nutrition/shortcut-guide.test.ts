import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GUIDE_MD } from "./shortcut-guide";
import { guideFor, parseGuide } from "./guide-render";

describe("shortcut guide", () => {
  it("bundled constant equals docs/apple-health-shortcut.md", () => {
    const doc = readFileSync(path.join(process.cwd(), "docs", "apple-health-shortcut.md"), "utf8");
    expect(GUIDE_MD).toBe(doc);
  });
});

describe("parseGuide", () => {
  it("parses headings, lists, code blocks, tables and paragraphs", () => {
    const md = "# T\n\npara one\ncontinues\n\n- a\n- b\n\n1. x\n2. y\n\n```sh\ncurl x\n```\n\n| H1 | H2 |\n| --- | --- |\n| c1 | c2 |\n";
    expect(parseGuide(md)).toEqual([
      { type: "heading", level: 1, text: "T" },
      { type: "para", text: "para one continues" },
      { type: "ul", items: ["a", "b"] },
      { type: "ol", start: 1, items: ["x", "y"] },
      { type: "code", text: "curl x" },
      { type: "table", head: ["H1", "H2"], rows: [["c1", "c2"]] },
    ]);
  });
  it("handles the real guide without dropping content", () => {
    const blocks = parseGuide(GUIDE_MD);
    expect(blocks.some((b) => b.type === "table")).toBe(true);
    expect(blocks.some((b) => b.type === "code")).toBe(true);
    expect(blocks.filter((b) => b.type === "heading").length).toBeGreaterThan(5);
  });
});

describe("guideFor", () => {
  const doc = readFileSync(path.join(process.cwd(), "docs", "apple-health-shortcut.md"), "utf8");

  it("the owner's guide is today's guide: Cronometer's Part 1 only", () => {
    const g = guideFor(GUIDE_MD, "cronometer");
    expect(g).toContain("## Part 1: Set up Cronometer");
    expect(g).not.toContain("MyFitnessPal");
    // Only the MyFitnessPal section is removed; everything else is the doc as written.
    const start = doc.indexOf("## Part 1: Set up MyFitnessPal");
    const end = doc.indexOf("\n## ", start + 1) + 1;
    expect(g).toBe(doc.slice(0, start) + doc.slice(end));
  });

  it("her guide names MyFitnessPal throughout", () => {
    const g = guideFor(GUIDE_MD, "myfitnesspal");
    expect(g).toContain("## Part 1: Set up MyFitnessPal");
    expect(g).not.toContain("Cronometer");
    expect(g).toContain("## Part 2: The nutrient list");
  });
});
