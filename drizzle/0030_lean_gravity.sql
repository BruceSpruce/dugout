CREATE TABLE "dugout_game_coach_offer" (
	"game_id" integer NOT NULL,
	"season_no" integer NOT NULL,
	"window" text NOT NULL,
	"club_id" integer NOT NULL,
	"tier" integer NOT NULL,
	"kind" text NOT NULL,
	"replaced_coach_id" integer,
	"created_position" integer NOT NULL,
	"expected_place" integer,
	"goal" text,
	"extra_goal" text,
	"decided_at" timestamp with time zone,
	"accepted" boolean,
	CONSTRAINT "dugout_game_coach_offer_game_id_season_no_window_club_id_pk" PRIMARY KEY("game_id","season_no","window","club_id"),
	CONSTRAINT "game_coach_offer_window_ck" CHECK ("dugout_game_coach_offer"."window" in ('summer', 'winter')),
	CONSTRAINT "game_coach_offer_kind_ck" CHECK ("dugout_game_coach_offer"."kind" in ('vacancy', 'replace')),
	CONSTRAINT "game_coach_offer_replaced_ck" CHECK (("dugout_game_coach_offer"."kind" = 'replace') = ("dugout_game_coach_offer"."replaced_coach_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "dugout_game_coach_move" DROP CONSTRAINT "game_coach_move_detail_ck";--> statement-breakpoint
ALTER TABLE "dugout_game_message" DROP CONSTRAINT "game_message_kind_ck";--> statement-breakpoint
ALTER TABLE "dugout_game_coach_offer" ADD CONSTRAINT "dugout_game_coach_offer_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_coach_offer" ADD CONSTRAINT "dugout_game_coach_offer_club_id_dugout_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."dugout_club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_coach_offer" ADD CONSTRAINT "dugout_game_coach_offer_replaced_coach_id_dugout_game_coach_id_fk" FOREIGN KEY ("replaced_coach_id") REFERENCES "public"."dugout_game_coach"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_coach_offer_pending_idx" ON "dugout_game_coach_offer" USING btree ("game_id") WHERE "dugout_game_coach_offer"."decided_at" is null;--> statement-breakpoint
ALTER TABLE "dugout_game_coach_move" ADD CONSTRAINT "game_coach_move_detail_ck" CHECK (("dugout_game_coach_move"."kind" = 'sacked' and "dugout_game_coach_move"."reason" in ('losses', 'relegation', 'cupUpset', 'random', 'replaced') and "dugout_game_coach_move"."source" is null and "dugout_game_coach_move"."from_club_id" is null)
				or ("dugout_game_coach_move"."kind" = 'hired' and "dugout_game_coach_move"."reason" is null and "dugout_game_coach_move"."source" in ('unemployed', 'poached', 'new')
					and ("dugout_game_coach_move"."source" = 'poached') = ("dugout_game_coach_move"."from_club_id" is not null)));--> statement-breakpoint
ALTER TABLE "dugout_game_message" ADD CONSTRAINT "game_message_kind_ck" CHECK ("dugout_game_message"."kind" in ('cupDraw', 'coachWindow', 'seasonEnd', 'worldMoves', 'coachOffers'));