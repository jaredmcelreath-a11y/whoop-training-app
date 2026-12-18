import { z } from "zod";

const creds = (required: boolean) => (required ? z.string().min(1) : z.string().min(1).optional());

/**
 * The schema for one wearable: its own client vars are required, the other's optional. Built per
 * wearable (not refined after) so a missing WHOOP var is listed alongside every other missing var.
 */
function schemaFor(wearable: "whoop" | "oura") {
  const whoop = wearable === "whoop";
  return z.object({
    WEARABLE: z.enum(["whoop", "oura"]).default("whoop"),
    WHOOP_CLIENT_ID: creds(whoop),
    WHOOP_CLIENT_SECRET: creds(whoop),
    WHOOP_REDIRECT_URI: creds(whoop),
    OURA_CLIENT_ID: creds(!whoop),
    OURA_CLIENT_SECRET: creds(!whoop),
    OURA_REDIRECT_URI: creds(!whoop),
    APP_PASSWORD_HASH: z.string().regex(
      /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/,
      "must be a bcrypt hash (in .env, escape each $ as \\$)",
    ),
    SESSION_SECRET: z.string().min(32),
    TOKEN_ENC_KEY: z
      .string()
      .refine((v) => Buffer.from(v, "base64").length === 32, {
        message: "must be base64 encoding of exactly 32 bytes",
      }),
    CRON_SECRET: z.string().min(1),
    INGEST_TOKEN: z.string().min(32),
    DATABASE_URL: z.string().min(1).optional(),
    OWNER_TZ: z.string().min(1).default("America/Chicago"),
  });
}

export type Env = z.infer<ReturnType<typeof schemaFor>>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  // An unknown WEARABLE still gets a schema; its enum then reports the bad value.
  const result = schemaFor(source.WEARABLE === "oura" ? "oura" : "whoop").safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map(
      (i) => `${i.path.join(".")}: ${i.message}`,
    );
    throw new Error(`Invalid environment:\n${lines.join("\n")}`);
  }
  return result.data;
}

let cached: Env | undefined;

export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Test helper: clears the cached env. */
export function resetEnvCache(): void {
  cached = undefined;
}

/** The WHOOP client vars, as strings; throws if this deployment is not on WHOOP. */
export function whoopEnv(env: Env = getEnv()): { WHOOP_CLIENT_ID: string; WHOOP_CLIENT_SECRET: string; WHOOP_REDIRECT_URI: string } {
  const { WHOOP_CLIENT_ID, WHOOP_CLIENT_SECRET, WHOOP_REDIRECT_URI } = env;
  if (!WHOOP_CLIENT_ID || !WHOOP_CLIENT_SECRET || !WHOOP_REDIRECT_URI) {
    throw new Error("WHOOP is not configured for this deployment (WEARABLE is not whoop)");
  }
  return { WHOOP_CLIENT_ID, WHOOP_CLIENT_SECRET, WHOOP_REDIRECT_URI };
}

/** The Oura client vars, as strings; throws if this deployment is not on Oura. */
export function ouraEnv(env: Env = getEnv()): { OURA_CLIENT_ID: string; OURA_CLIENT_SECRET: string; OURA_REDIRECT_URI: string } {
  const { OURA_CLIENT_ID, OURA_CLIENT_SECRET, OURA_REDIRECT_URI } = env;
  if (!OURA_CLIENT_ID || !OURA_CLIENT_SECRET || !OURA_REDIRECT_URI) {
    throw new Error("Oura is not configured for this deployment (WEARABLE is not oura)");
  }
  return { OURA_CLIENT_ID, OURA_CLIENT_SECRET, OURA_REDIRECT_URI };
}
