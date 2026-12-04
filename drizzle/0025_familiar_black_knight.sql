CREATE TABLE "dugout_game_coach_move" (
	"game_id" integer NOT NULL,
	"season_no" integer NOT NULL,
	"window" text NOT NULL,
	"seq" integer NOT NULL,
	"position" integer NOT NULL,
	"coach_id" integer NOT NULL,
	"club_id" integer NOT NULL,
	"kind" text NOT NULL,
	"reason" text,
	"source" text,
	"from_club_id" integer,
	CONSTRAINT "dugout_game_coach_move_game_id_season_no_window_seq_pk" PRIMARY KEY("game_id","season_no","window","seq"),
	CONSTRAINT "game_coach_move_once_uq" UNIQUE("game_id","season_no","window","coach_id","kind"),
	CONSTRAINT "game_coach_move_window_ck" CHECK ("dugout_game_coach_move"."window" in ('summer', 'winter')),
	CONSTRAINT "game_coach_move_kind_ck" CHECK ("dugout_game_coach_move"."kind" in ('sacked', 'hired')),
	CONSTRAINT "game_coach_move_detail_ck" CHECK (("dugout_game_coach_move"."kind" = 'sacked' and "dugout_game_coach_move"."reason" in ('losses', 'relegation', 'cupUpset', 'random') and "dugout_game_coach_move"."source" is null and "dugout_game_coach_move"."from_club_id" is null)
				or ("dugout_game_coach_move"."kind" = 'hired' and "dugout_game_coach_move"."reason" is null and "dugout_game_coach_move"."source" in ('unemployed', 'poached', 'new')
					and ("dugout_game_coach_move"."source" = 'poached') = ("dugout_game_coach_move"."from_club_id" is not null)))
);
--> statement-breakpoint
ALTER TABLE "dugout_game_coach_move" ADD CONSTRAINT "dugout_game_coach_move_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_coach_move" ADD CONSTRAINT "dugout_game_coach_move_coach_id_dugout_game_coach_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."dugout_game_coach"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_coach_move" ADD CONSTRAINT "dugout_game_coach_move_club_id_dugout_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."dugout_club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_coach_move" ADD CONSTRAINT "dugout_game_coach_move_from_club_id_dugout_club_id_fk" FOREIGN KEY ("from_club_id") REFERENCES "public"."dugout_club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_coach_move_coach_idx" ON "dugout_game_coach_move" USING btree ("coach_id");