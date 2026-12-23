CREATE TABLE "dugout_game_transfer" (
	"game_id" integer NOT NULL,
	"season_no" integer NOT NULL,
	"window" text NOT NULL,
	"seq" integer NOT NULL,
	"position" integer NOT NULL,
	"player_id" integer NOT NULL,
	"from_club_id" integer NOT NULL,
	"to_club_id" integer NOT NULL,
	"seller_coach_id" integer NOT NULL,
	"buyer_coach_id" integer NOT NULL,
	"price" double precision NOT NULL,
	"income" double precision NOT NULL,
	"overall" double precision NOT NULL,
	"age" smallint,
	"buyer_tier" smallint NOT NULL,
	"seller_tier" smallint NOT NULL,
	"buyer_floor" double precision NOT NULL,
	"seller_floor" double precision NOT NULL,
	CONSTRAINT "dugout_game_transfer_game_id_season_no_window_seq_pk" PRIMARY KEY("game_id","season_no","window","seq"),
	CONSTRAINT "game_transfer_once_uq" UNIQUE("game_id","season_no","window","player_id"),
	CONSTRAINT "game_transfer_window_ck" CHECK ("dugout_game_transfer"."window" in ('summer', 'winter')),
	CONSTRAINT "game_transfer_clubs_ck" CHECK ("dugout_game_transfer"."from_club_id" <> "dugout_game_transfer"."to_club_id"),
	CONSTRAINT "game_transfer_price_ck" CHECK ("dugout_game_transfer"."price" > 0),
	CONSTRAINT "game_transfer_income_ck" CHECK ("dugout_game_transfer"."income" >= 0 and "dugout_game_transfer"."income" <= "dugout_game_transfer"."price")
);
--> statement-breakpoint
ALTER TABLE "dugout_game_message" DROP CONSTRAINT "game_message_kind_ck";--> statement-breakpoint
ALTER TABLE "dugout_game_transfer" ADD CONSTRAINT "dugout_game_transfer_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_transfer" ADD CONSTRAINT "dugout_game_transfer_player_id_dugout_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."dugout_player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_transfer" ADD CONSTRAINT "dugout_game_transfer_from_club_id_dugout_club_id_fk" FOREIGN KEY ("from_club_id") REFERENCES "public"."dugout_club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_transfer" ADD CONSTRAINT "dugout_game_transfer_to_club_id_dugout_club_id_fk" FOREIGN KEY ("to_club_id") REFERENCES "public"."dugout_club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_transfer" ADD CONSTRAINT "dugout_game_transfer_seller_coach_id_dugout_game_coach_id_fk" FOREIGN KEY ("seller_coach_id") REFERENCES "public"."dugout_game_coach"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_transfer" ADD CONSTRAINT "dugout_game_transfer_buyer_coach_id_dugout_game_coach_id_fk" FOREIGN KEY ("buyer_coach_id") REFERENCES "public"."dugout_game_coach"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_transfer_buyer_idx" ON "dugout_game_transfer" USING btree ("buyer_coach_id");--> statement-breakpoint
CREATE INDEX "game_transfer_seller_idx" ON "dugout_game_transfer" USING btree ("seller_coach_id");--> statement-breakpoint
CREATE INDEX "game_transfer_player_idx" ON "dugout_game_transfer" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "game_transfer_game_from_club_idx" ON "dugout_game_transfer" USING btree ("game_id","from_club_id");--> statement-breakpoint
CREATE INDEX "game_transfer_game_to_club_idx" ON "dugout_game_transfer" USING btree ("game_id","to_club_id");--> statement-breakpoint
ALTER TABLE "dugout_game_message" ADD CONSTRAINT "game_message_kind_ck" CHECK ("dugout_game_message"."kind" in ('cupDraw', 'coachWindow', 'seasonEnd', 'worldMoves', 'coachOffers', 'transfers'));