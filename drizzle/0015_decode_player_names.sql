-- API-Football sends some player names HTML-escaped; new imports decode them (normalize.ts).
UPDATE "dugout_player" SET "name" = replace("name", '&apos;', '''') WHERE "name" LIKE '%&apos;%';
