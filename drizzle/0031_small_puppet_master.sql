CREATE TABLE "dugout_game_training_session" (
	"game_id" integer NOT NULL,
	"season_no" integer NOT NULL,
	"league_step" integer NOT NULL,
	"coach_id" integer NOT NULL,
	"club_id" integer NOT NULL,
	"step" integer NOT NULL,
	"kind" text NOT NULL,
	"area" text NOT NULL,
	"player_id" integer,
	"cost" double precision NOT NULL,
	"gains" jsonb NOT NULL,
	"injuries" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dugout_game_training_session_game_id_season_no_league_step_coach_id_pk" PRIMARY KEY("game_id","season_no","league_step","coach_id"),
	CONSTRAINT "game_training_session_kind_ck" CHECK ("dugout_game_training_session"."kind" in ('team', 'individual')),
	CONSTRAINT "game_training_session_player_ck" CHECK (("dugout_game_training_session"."kind" = 'individual') = ("dugout_game_training_session"."player_id" is not null)),
	CONSTRAINT "game_training_session_cost_ck" CHECK ("dugout_game_training_session"."cost" > 0)
);
--> statement-breakpoint
ALTER TABLE "dugout_game_training_session" ADD CONSTRAINT "dugout_game_training_session_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_training_session" ADD CONSTRAINT "dugout_game_training_session_coach_id_dugout_game_coach_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."dugout_game_coach"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_training_session" ADD CONSTRAINT "dugout_game_training_session_club_id_dugout_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."dugout_club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_training_session" ADD CONSTRAINT "dugout_game_training_session_player_id_dugout_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."dugout_player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_training_session_coach_idx" ON "dugout_game_training_session" USING btree ("coach_id");--> statement-breakpoint
CREATE INDEX "game_training_session_club_idx" ON "dugout_game_training_session" USING btree ("club_id");--> statement-breakpoint
CREATE INDEX "game_training_session_player_idx" ON "dugout_game_training_session" USING btree ("player_id");