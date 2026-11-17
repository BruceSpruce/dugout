CREATE TABLE "dugout_coach" (
	"club_id" integer PRIMARY KEY NOT NULL,
	"first_name" text,
	"last_name" text,
	"name" text NOT NULL,
	"nationality" text,
	"birth_date" date,
	"formation" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dugout_player" ALTER COLUMN "api_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "dugout_player" ADD COLUMN "source_key" text;--> statement-breakpoint
ALTER TABLE "dugout_coach" ADD CONSTRAINT "dugout_coach_club_id_dugout_club_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."dugout_club"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dugout_player" ADD CONSTRAINT "dugout_player_source_key_unique" UNIQUE("source_key");