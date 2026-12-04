ALTER TABLE "dugout_game_competition" DROP CONSTRAINT "game_competition_stage_ck";--> statement-breakpoint
ALTER TABLE "dugout_game_coach_season" ADD COLUMN "cup_delta" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "dugout_game_competition" ADD CONSTRAINT "game_competition_stage_ck" CHECK ("dugout_game_competition"."stage" in ('league', 'playoff', 'cup'));