-- Season transition: competitions and fixtures of one game, play-off stage, extra time and penalties.
-- The unique (league_api_id, season, squad_source) now covers imported rows only (game_id is null);
-- fixtures cascade with their competition, which cascades with its game.
ALTER TABLE "dugout_competition_season" DROP CONSTRAINT "competition_season_league_season_source_uq";--> statement-breakpoint
ALTER TABLE "dugout_fixture" DROP CONSTRAINT "dugout_fixture_competition_season_id_dugout_competition_season_id_fk";
--> statement-breakpoint
ALTER TABLE "dugout_competition_season" ADD COLUMN "game_id" integer;--> statement-breakpoint
ALTER TABLE "dugout_game_competition" ADD COLUMN "stage" text DEFAULT 'league' NOT NULL;--> statement-breakpoint
ALTER TABLE "dugout_game_result" ADD COLUMN "extra_time" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "dugout_game_result" ADD COLUMN "home_pens" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_result" ADD COLUMN "away_pens" smallint;--> statement-breakpoint
ALTER TABLE "dugout_competition_season" ADD CONSTRAINT "dugout_competition_season_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_fixture" ADD CONSTRAINT "dugout_fixture_competition_season_id_dugout_competition_season_id_fk" FOREIGN KEY ("competition_season_id") REFERENCES "public"."dugout_competition_season"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "competition_season_league_season_source_uq" ON "dugout_competition_season" USING btree ("league_api_id","season","squad_source") WHERE "dugout_competition_season"."game_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "competition_season_game_league_season_source_uq" ON "dugout_competition_season" USING btree ("game_id","league_api_id","season","squad_source") WHERE "dugout_competition_season"."game_id" is not null;--> statement-breakpoint
ALTER TABLE "dugout_game_competition" ADD CONSTRAINT "game_competition_stage_ck" CHECK ("dugout_game_competition"."stage" in ('league', 'playoff'));--> statement-breakpoint
ALTER TABLE "dugout_game_result" ADD CONSTRAINT "game_result_pens_ck" CHECK (("dugout_game_result"."home_pens" is null and "dugout_game_result"."away_pens" is null) or ("dugout_game_result"."home_pens" is not null and "dugout_game_result"."away_pens" is not null and "dugout_game_result"."home_pens" <> "dugout_game_result"."away_pens"));