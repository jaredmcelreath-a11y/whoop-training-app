import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { metadata, viewport } from "../layout";

describe("iPhone Home Screen metadata", () => {
  it("declares a standalone web app with a translucent status bar", () => {
    expect(metadata.appleWebApp).toMatchObject({
      capable: true,
      title: "Seventy3",
      statusBarStyle: "black-translucent",
    });
  });

  it("points the apple touch icon at a file that exists", () => {
    const apple = (metadata.icons as { apple: string }).apple;
    expect(apple).toBe("/icons/apple-touch-icon.png");
    expect(existsSync(join(process.cwd(), "public", apple))).toBe(true);
  });

  it("serves the 73 mark as an SVG favicon with a PNG fallback, both present", () => {
    const icon = (metadata.icons as { icon: { url: string; type: string }[] }).icon;
    expect(icon.map((i) => i.url)).toEqual(["/icons/icon.svg", "/icons/favicon-32.png"]);
    for (const i of icon) expect(existsSync(join(process.cwd(), "public", i.url)), i.url).toBe(true);
  });

  it("covers the notch and sets the theme colour", () => {
    expect(viewport.viewportFit).toBe("cover");
    expect(viewport.themeColor).toBe("#0b0e12");
  });
});

describe("per-deployment name", () => {
  it("takes the app name from APP_NAME", async () => {
    vi.stubEnv("APP_NAME", "Daily");
    vi.resetModules();
    try {
      const { default: manifest } = await import("../manifest");
      expect(manifest().name).toBe("Daily");
      expect(manifest().short_name).toBe("Daily");
      const { metadata: m } = await import("../layout");
      expect(m.title).toBe("Daily");
      expect(m.appleWebApp).toMatchObject({ title: "Daily" });
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
