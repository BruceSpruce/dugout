ALTER TABLE "dugout_game_goal" ADD COLUMN "assist_player_id" integer;--> statement-breakpoint
ALTER TABLE "dugout_game_goal" ADD COLUMN "penalty" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "goals" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "assists" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "shots" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "shots_on" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "key_passes" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "passes" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "passes_ok" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "tackles" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "interceptions" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "blocks" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "duels" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "duels_won" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "dribbles" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "dribbles_ok" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "fouls" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "fouled" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "saves" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "conceded" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "errors" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "penalties_missed" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_player_match" ADD COLUMN "rating" smallint;--> statement-breakpoint
ALTER TABLE "dugout_game_goal" ADD CONSTRAINT "dugout_game_goal_assist_player_id_dugout_player_id_fk" FOREIGN KEY ("assist_player_id") REFERENCES "public"."dugout_player"("id") ON DELETE no action ON UPDATE no action;