import { z } from "zod";
import type { WearableId } from "@/lib/wearable/types";

/**
 * Per-deployment settings that need no secrets: which wearable, the app's name and an optional
 * accent color. Read apart from getEnv() so `next build` works with no env vars. Defaults
 * reproduce the original app (WHOOP, "Seventy3", the stylesheet's accent).
 */
export type AppConfig = { wearable: WearableId; name: string; accent: string | null };

const schema = z.object({
  WEARABLE: z.enum(["whoop", "oura"]).default("whoop"),
  APP_NAME: z.string().min(1).max(30).default("Seventy3"),
  // Goes into a style attribute, so only a plain #rrggbb hex is allowed.
  APP_ACCENT: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "must be a #rrggbb hex color")
    .optional(),
});

function parse(source: Record<string, string | undefined>): AppConfig {
  const r = schema.safeParse({
    WEARABLE: source.WEARABLE,
    APP_NAME: source.APP_NAME,
    APP_ACCENT: source.APP_ACCENT,
  });
  if (!r.success) {
    const lines = r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid app config:\n${lines.join("\n")}`);
  }
  return { wearable: r.data.WEARABLE, name: r.data.APP_NAME, accent: r.data.APP_ACCENT ?? null };
}

let cached: AppConfig | undefined;

/** The deployment's config; process.env by default (memoized), or `source` for tests. */
export function appConfig(source?: Record<string, string | undefined>): AppConfig {
  if (source) return parse(source);
  cached ??= parse(process.env);
  return cached;
}
