DROP INDEX "fixture_home_club_idx";--> statement-breakpoint
CREATE INDEX "fixture_home_club_season_idx" ON "dugout_fixture" USING btree ("home_club_id","competition_season_id");