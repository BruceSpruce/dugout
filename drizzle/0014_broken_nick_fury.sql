CREATE TABLE "dugout_game_coach_match" (
	"game_id" integer NOT NULL,
	"season_no" integer NOT NULL,
	"fixture_id" integer NOT NULL,
	"coach_id" integer NOT NULL,
	"step" integer NOT NULL,
	"expected" double precision NOT NULL,
	"score" real NOT NULL,
	"delta" double precision NOT NULL,
	CONSTRAINT "dugout_game_coach_match_game_id_season_no_fixture_id_coach_id_pk" PRIMARY KEY("game_id","season_no","fixture_id","coach_id")
);
--> statement-breakpoint
ALTER TABLE "dugout_game" ADD COLUMN "ranking_seeded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dugout_game_coach" ADD COLUMN "points" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "dugout_game_coach" ADD COLUMN "seed_points" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "dugout_game_coach" ADD COLUMN "rank" integer;--> statement-breakpoint
ALTER TABLE "dugout_game_coach" ADD COLUMN "prev_rank" integer;--> statement-breakpoint
ALTER TABLE "dugout_game_coach_match" ADD CONSTRAINT "dugout_game_coach_match_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_coach_match" ADD CONSTRAINT "dugout_game_coach_match_fixture_id_dugout_fixture_id_fk" FOREIGN KEY ("fixture_id") REFERENCES "public"."dugout_fixture"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_coach_match" ADD CONSTRAINT "dugout_game_coach_match_coach_id_dugout_game_coach_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."dugout_game_coach"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_coach_match_game_coach_season_idx" ON "dugout_game_coach_match" USING btree ("game_id","coach_id","season_no");--> statement-breakpoint
CREATE INDEX "game_coach_match_coach_idx" ON "dugout_game_coach_match" USING btree ("coach_id");--> statement-breakpoint
CREATE INDEX "game_coach_match_fixture_idx" ON "dugout_game_coach_match" USING btree ("fixture_id");