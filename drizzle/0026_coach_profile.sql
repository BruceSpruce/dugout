ALTER TABLE "dugout_game_coach" ADD COLUMN "nationality" text;--> statement-breakpoint
ALTER TABLE "dugout_game_coach" ADD COLUMN "birth_date" date;
--> statement-breakpoint
update dugout_game_coach g set nationality = c.nationality, birth_date = c.birth_date from dugout_coach c where not g.is_human and g.name = c.name and g.nationality is null and (select count(*) from dugout_coach c2 where c2.name = c.name) = 1;
