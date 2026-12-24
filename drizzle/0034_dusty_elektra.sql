CREATE TABLE "dugout_game_generation" (
	"game_id" integer NOT NULL,
	"season_no" integer NOT NULL,
	"player_id" integer NOT NULL,
	"club_id" integer NOT NULL,
	"kind" text NOT NULL,
	"age" smallint NOT NULL,
	"overall" double precision NOT NULL,
	"potential" double precision,
	"start_values" jsonb,
	CONSTRAINT "dugout_game_generation_game_id_player_id_kind_pk" PRIMARY KEY("game_id","player_id","kind"),
	CONSTRAINT "game_generation_kind_ck" CHECK ("dugout_game_generation"."kind" in ('joined', 'retired')),
	CONSTRAINT "game_generation_start_ck" CHECK (("dugout_game_generation"."kind" = 'joined') = ("dugout_game_generation"."start_values" is not null))
);
--> statement-breakpoint
ALTER TABLE "dugout_game_message" DROP CONSTRAINT "game_message_kind_ck";--> statement-breakpoint
ALTER TABLE "dugout_game_player_attributes" ADD COLUMN "potential" real;--> statement-breakpoint
ALTER TABLE "dugout_game_player_attributes" ADD COLUMN "retired_season" integer;--> statement-breakpoint
ALTER TABLE "dugout_game_transfer" ADD COLUMN "potential" double precision;--> statement-breakpoint
ALTER TABLE "dugout_player" ADD COLUMN "game_id" integer;--> statement-breakpoint
ALTER TABLE "dugout_game_generation" ADD CONSTRAINT "dugout_game_generation_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_generation" ADD CONSTRAINT "dugout_game_generation_player_id_dugout_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."dugout_player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_generation" ADD CONSTRAINT "dugout_game_generation_club_id_dugout_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."dugout_club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_generation_game_season_club_idx" ON "dugout_game_generation" USING btree ("game_id","season_no","club_id");--> statement-breakpoint
CREATE INDEX "game_generation_player_idx" ON "dugout_game_generation" USING btree ("player_id");--> statement-breakpoint
ALTER TABLE "dugout_player" ADD CONSTRAINT "dugout_player_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_goal_player_idx" ON "dugout_game_goal" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "game_goal_assist_player_idx" ON "dugout_game_goal" USING btree ("assist_player_id");--> statement-breakpoint
CREATE INDEX "game_player_attributes_player_idx" ON "dugout_game_player_attributes" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "game_player_development_player_idx" ON "dugout_game_player_development" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "game_player_match_player_idx" ON "dugout_game_player_match" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "player_game_idx" ON "dugout_player" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "squad_member_player_idx" ON "dugout_squad_member" USING btree ("player_id");--> statement-breakpoint
ALTER TABLE "dugout_game_message" ADD CONSTRAINT "game_message_kind_ck" CHECK ("dugout_game_message"."kind" in ('cupDraw', 'coachWindow', 'seasonEnd', 'worldMoves', 'coachOffers', 'transfers', 'generations'));