CREATE TABLE "dugout_game_player_development" (
	"game_id" integer NOT NULL,
	"season_no" integer NOT NULL,
	"player_id" integer NOT NULL,
	"club_id" integer NOT NULL,
	"age" smallint,
	"rated_apps" smallint NOT NULL,
	"avg_rating" smallint,
	"coach_offset" real NOT NULL,
	"overall_before" real NOT NULL,
	"overall_after" real NOT NULL,
	"deltas" jsonb NOT NULL,
	CONSTRAINT "dugout_game_player_development_game_id_season_no_player_id_pk" PRIMARY KEY("game_id","season_no","player_id")
);
--> statement-breakpoint
CREATE TABLE "dugout_game_training_step" (
	"game_id" integer NOT NULL,
	"season_no" integer NOT NULL,
	"step" integer NOT NULL,
	"focus" text NOT NULL,
	CONSTRAINT "dugout_game_training_step_game_id_season_no_step_pk" PRIMARY KEY("game_id","season_no","step")
);
--> statement-breakpoint
ALTER TABLE "dugout_game" ADD COLUMN "training_focus" text DEFAULT 'balanced' NOT NULL;--> statement-breakpoint
ALTER TABLE "dugout_game_player_development" ADD CONSTRAINT "dugout_game_player_development_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_player_development" ADD CONSTRAINT "dugout_game_player_development_player_id_dugout_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."dugout_player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_player_development" ADD CONSTRAINT "dugout_game_player_development_club_id_dugout_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."dugout_club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_training_step" ADD CONSTRAINT "dugout_game_training_step_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_player_development_game_season_club_idx" ON "dugout_game_player_development" USING btree ("game_id","season_no","club_id");