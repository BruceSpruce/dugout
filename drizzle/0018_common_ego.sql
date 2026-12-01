CREATE TABLE "dugout_game_player_attributes" (
	"game_id" integer NOT NULL,
	"player_id" integer NOT NULL,
	"club_id" integer NOT NULL,
	"position" text NOT NULL,
	"minutes" integer NOT NULL,
	"finishing" real NOT NULL,
	"shooting" real NOT NULL,
	"penalties" real NOT NULL,
	"heading" real NOT NULL,
	"passing" real NOT NULL,
	"key_passing" real NOT NULL,
	"dribbling" real NOT NULL,
	"tackling" real NOT NULL,
	"interceptions" real NOT NULL,
	"duels" real NOT NULL,
	"marking" real NOT NULL,
	"shot_stopping" real NOT NULL,
	"penalty_saving" real NOT NULL,
	"sweeping" real NOT NULL,
	"pace" real NOT NULL,
	"stamina" real NOT NULL,
	"discipline" real NOT NULL,
	"injury_proneness" real NOT NULL,
	"class" real NOT NULL,
	CONSTRAINT "dugout_game_player_attributes_game_id_player_id_pk" PRIMARY KEY("game_id","player_id")
);
--> statement-breakpoint
ALTER TABLE "dugout_game_player_attributes" ADD CONSTRAINT "dugout_game_player_attributes_game_id_dugout_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."dugout_game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_player_attributes" ADD CONSTRAINT "dugout_game_player_attributes_player_id_dugout_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."dugout_player"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_game_player_attributes" ADD CONSTRAINT "dugout_game_player_attributes_club_id_dugout_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."dugout_club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_player_attributes_game_club_idx" ON "dugout_game_player_attributes" USING btree ("game_id","club_id");