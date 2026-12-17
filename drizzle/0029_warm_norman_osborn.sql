CREATE TABLE "dugout_game_start_swap" (
	"game_id" integer NOT NULL,
	"swap_no" integer NOT NULL,
	"leaving_player_id" integer,
	"incoming_player_id" integer,
	"other_club_id" integer,
	"decided_at" timestamp with time zone,
	"skipped" boolean DEFAULT false NOT NULL,
	CONSTRAINT "dugout_game_start_swap_game_id_swap_no_pk" PRIMARY KEY("game_id","swap_no"),
	CONSTRAINT "game_start_swap_no_ck" CHECK ("dugout_game_start_swap"."swap_no" between 1 and 3)
);
--> statement-breakpoint
ALTER TABLE "dugout_game_start_swap" ADD CONSTRAINT "dugout_game_start_swap_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_start_swap" ADD CONSTRAINT "dugout_game_start_swap_leaving_player_id_dugout_player_id_fk" FOREIGN KEY ("leaving_player_id") REFERENCES "public"."dugout_player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_start_swap" ADD CONSTRAINT "dugout_game_start_swap_incoming_player_id_dugout_player_id_fk" FOREIGN KEY ("incoming_player_id") REFERENCES "public"."dugout_player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_start_swap" ADD CONSTRAINT "dugout_game_start_swap_other_club_id_dugout_club_id_fk" FOREIGN KEY ("other_club_id") REFERENCES "public"."dugout_club"("id") ON DELETE no action ON UPDATE no action;