CREATE TABLE "metric_readings" (
	"local_date" date PRIMARY KEY NOT NULL,
	"vo2max" double precision,
	"whoop_age" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- History moves over as it was: each week's reading keeps its Monday as its date.
INSERT INTO "metric_readings" ("local_date", "vo2max", "whoop_age", "updated_at")
  SELECT "week_start", "vo2max", "whoop_age", "updated_at" FROM "weekly_metrics";
