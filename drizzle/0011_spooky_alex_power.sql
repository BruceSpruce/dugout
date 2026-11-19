ALTER TABLE "dugout_competition_season" DROP CONSTRAINT "competition_season_league_season_uq";--> statement-breakpoint
ALTER TABLE "dugout_competition_season" ADD COLUMN "squad_source" text DEFAULT 'generated' NOT NULL;--> statement-breakpoint
ALTER TABLE "dugout_competition_season" ADD COLUMN "ready_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dugout_competition_season" ADD CONSTRAINT "competition_season_league_season_source_uq" UNIQUE("league_api_id","season","squad_source");--> statement-breakpoint
-- Backfill: the Premier League has real API-Football squads since S-01, so its season is the ready "api" version.
UPDATE "dugout_competition_season" SET "squad_source" = 'api', "ready_at" = now() WHERE "league_api_id" = 39;
