import { getDb } from "@/db/client";
import { OwnerDatabaseError, seedFitnessDeployment, type FitnessSeedInput } from "@/lib/setup/fitness-seed";

// Sets up HER deployment's database (second deployment, spec §8): a fitness plan resting Thursday
// and Sunday, the lose goal and her reference profile. Run with her env file, never the owner's:
//   npx tsx --env-file=.env.her.local scripts/setup-fitness.ts --profile female_31_50
// Prints only the start date, the placeholder race date and her first week's session count.
// It reads only the env file given on the command line: the repo's own .env files hold the
// owner's values, so they are never loaded here.
const PROFILES = ["female_19_30", "female_31_50"] as const;

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("No DATABASE_URL. Run with --env-file=.env.her.local (her database).");
    process.exit(1);
  }
  if (process.env.WEARABLE !== "oura") {
    console.error("This env is not an Oura deployment (WEARABLE must be oura). Use her env file.");
    process.exit(1);
  }
  const at = process.argv.indexOf("--profile");
  const profile = at > 0 ? process.argv[at + 1] : undefined;
  if (!PROFILES.includes(profile as (typeof PROFILES)[number])) {
    console.error(`Pass --profile ${PROFILES.join(" or ")}.`);
    process.exit(1);
  }
  const tz = process.env.OWNER_TZ || "America/Chicago";
  const r = await seedFitnessDeployment(getDb(), { now: new Date(), tz, refProfile: profile as FitnessSeedInput["refProfile"] });
  console.log(`Set up. Plan starts ${r.seasonStart}; placeholder race date ${r.raceDate}; ${r.created} sessions in week one.`);
  process.exit(0);
}

main().catch((e) => {
  // The message only, with any connection string redacted: a driver error can quote it.
  const msg = e instanceof Error ? e.message : String(e);
  console.error(e instanceof OwnerDatabaseError ? msg : `Setup failed: ${msg.replace(/postgres(ql)?:\/\/\S+/g, "[database url]")}`);
  process.exit(1);
});
