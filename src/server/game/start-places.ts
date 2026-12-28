// Start places (startPlaces) of the clubs of imported leagues, read from their fixtures.

import { sql } from "drizzle-orm";

import type { DbOrTx } from "~/server/db/types";
import { type StartPlace, startPlaces } from "./world";

/** The start place of every club in the fixtures of `leagues` (competitions of season 1 of a career). */
export async function loadStartPlaces(
	db: DbOrTx,
	leagues: readonly { competitionSeasonId: number; tier: number }[],
): Promise<Map<number, StartPlace>> {
	const tierOf = new Map(leagues.map((l) => [l.competitionSeasonId, l.tier]));
	const rows = await db.execute<{
		competition_season_id: number;
		home_club_id: number;
		away_club_id: number;
		home_goals: number | null;
		away_goals: number | null;
	}>(
		sql`select competition_season_id, home_club_id, away_club_id, home_goals, away_goals
			from dugout_fixture
			where competition_season_id = any(${`{${[...tierOf.keys()].join(",")}}`}::int[])
			order by id`,
	);
	const ids = [
		...new Set(rows.flatMap((r) => [r.home_club_id, r.away_club_id])),
	];
	const clubs = await db.execute<{
		id: number;
		name: string;
		source_key: string | null;
	}>(
		sql`select id, name, source_key from dugout_club
			where id = any(${`{${ids.join(",")}}`}::int[]) order by id`,
	);
	return startPlaces(
		clubs.map((c) => ({
			clubId: c.id,
			clubName: c.name,
			sourceKey: c.source_key,
		})),
		rows.map((r) => ({
			competitionSeasonId: r.competition_season_id,
			tier: tierOf.get(r.competition_season_id) as number,
			homeClubId: r.home_club_id,
			awayClubId: r.away_club_id,
			homeGoals: r.home_goals,
			awayGoals: r.away_goals,
		})),
	);
}
