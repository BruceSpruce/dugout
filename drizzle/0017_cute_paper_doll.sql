-- Board objective: all careers are deleted first (owner's decision, no backup). Their competitions and
-- fixtures, coaches, results, goals, lineups, states and live matches cascade with the game.
DELETE FROM "dugout_game";--> statement-breakpoint
CREATE TABLE "dugout_game_coach_season" (
	"game_id" integer NOT NULL,
	"season_no" integer NOT NULL,
	"coach_id" integer NOT NULL,
	"league_api_id" integer NOT NULL,
	"expected_place" integer NOT NULL,
	"goal" text NOT NULL,
	"extra_goal" text NOT NULL,
	"final_place" integer,
	"outcome" text,
	"move" text,
	"goal_delta" double precision DEFAULT 0 NOT NULL,
	"move_delta" double precision DEFAULT 0 NOT NULL,
	CONSTRAINT "dugout_game_coach_season_game_id_season_no_coach_id_pk" PRIMARY KEY("game_id","season_no","coach_id"),
	CONSTRAINT "game_coach_season_outcome_ck" CHECK ("dugout_game_coach_season"."outcome" in ('failed', 'met', 'exceeded')),
	CONSTRAINT "game_coach_season_move_ck" CHECK ("dugout_game_coach_season"."move" in ('promoted', 'playoff', 'relegated'))
);
--> statement-breakpoint
CREATE TABLE "dugout_game_player_match" (
	"game_id" integer NOT NULL,
	"season_no" integer NOT NULL,
	"fixture_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"club_id" integer NOT NULL,
	"step" integer NOT NULL,
	"minutes" integer NOT NULL,
	"yellow" boolean NOT NULL,
	"red" text,
	"injured" integer NOT NULL,
	CONSTRAINT "dugout_game_player_match_game_id_season_no_fixture_id_player_id_pk" PRIMARY KEY("game_id","season_no","fixture_id","player_id")
);
--> statement-breakpoint
ALTER TABLE "dugout_game_coach_season" ADD CONSTRAINT "dugout_game_coach_season_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_coach_season" ADD CONSTRAINT "dugout_game_coach_season_coach_id_dugout_game_coach_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."dugout_game_coach"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD CONSTRAINT "dugout_game_player_match_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD CONSTRAINT "dugout_game_player_match_fixture_id_dugout_fixture_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."dugout_fixture"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD CONSTRAINT "dugout_game_player_match_player_id_dugout_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."dugout_player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD CONSTRAINT "dugout_game_player_match_club_id_dugout_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."dugout_club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_coach_season_coach_idx" ON "dugout_game_coach_season" USING btree ("coach_id");--> statement-breakpoint
CREATE INDEX "game_player_match_game_season_club_idx" ON "dugout_game_player_match" USING btree ("game_id","season_no","club_id");--> statement-breakpoint
CREATE INDEX "game_player_match_game_player_idx" ON "dugout_game_player_match" USING btree ("game_id","player_id");