CREATE TABLE "dugout_game_leave_request" (
	"game_id" integer NOT NULL,
	"season_no" integer NOT NULL,
	"window" text NOT NULL,
	"player_id" integer NOT NULL,
	"position" integer NOT NULL,
	"coach_id" integer NOT NULL,
	"club_id" integer NOT NULL,
	"market_value" double precision NOT NULL,
	"share" double precision NOT NULL,
	"cost" double precision NOT NULL,
	"decision" text,
	CONSTRAINT "dugout_game_leave_request_game_id_season_no_window_player_id_pk" PRIMARY KEY("game_id","season_no","window","player_id"),
	CONSTRAINT "game_leave_request_window_ck" CHECK ("dugout_game_leave_request"."window" in ('summer', 'winter')),
	CONSTRAINT "game_leave_request_decision_ck" CHECK ("dugout_game_leave_request"."decision" in ('kept', 'sold', 'lapsed')),
	CONSTRAINT "game_leave_request_cost_ck" CHECK ("dugout_game_leave_request"."cost" > 0),
	CONSTRAINT "game_leave_request_share_ck" CHECK ("dugout_game_leave_request"."share" >= 0.15 and "dugout_game_leave_request"."share" <= 0.4)
);
--> statement-breakpoint
ALTER TABLE "dugout_game" ADD COLUMN "transfer_window_position" integer;--> statement-breakpoint
ALTER TABLE "dugout_game_leave_request" ADD CONSTRAINT "dugout_game_leave_request_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_leave_request" ADD CONSTRAINT "dugout_game_leave_request_player_id_dugout_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."dugout_player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_leave_request" ADD CONSTRAINT "dugout_game_leave_request_coach_id_dugout_game_coach_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."dugout_game_coach"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_leave_request" ADD CONSTRAINT "dugout_game_leave_request_club_id_dugout_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."dugout_club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_leave_request_coach_idx" ON "dugout_game_leave_request" USING btree ("coach_id");--> statement-breakpoint
CREATE INDEX "game_leave_request_player_idx" ON "dugout_game_leave_request" USING btree ("player_id");