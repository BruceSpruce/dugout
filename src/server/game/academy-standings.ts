// The standing of every club outside the market of a career (the background leagues and the European
// pool), which the potentials of its academy follow (academyShift): the offset its squads were scaled
// with and its place of 2024/25, both fixed by the competitions of season 1. Thin SQL, read by
// runGenerations and by generations:report --background.

import { sql } from "drizzle-orm";

import { squadLevelOffset } from "~/engine/career-leagues";
import type { AcademyStanding } from "~/engine/generations";
import { EUROPE_POOL } from "~/import/world/europe-pool";
import type { DbOrTx } from "~/server/db/types";
import { hasPlayersIn } from "./europe-pool";
import { loadStartPlaces } from "./start-places";
import type { SquadSourceCompetition } from "./world";

/**
 * By club id; empty for a career without background leagues and pool. `gameId`: the pool has only the
 * clubs this career began with; without it (the report) all of them.
 */
export async function loadAcademyStandings(
	db: DbOrTx,
	sources: readonly SquadSourceCompetition[],
	gameId?: number,
): Promise<Map<number, AcademyStanding>> {
	const out = new Map<number, AcademyStanding>();
	for (const source of sources) {
		if (source.background === undefined) continue;
		const strengthOffset = squadLevelOffset({
			strengthOffset: source.strengthOffset,
			squadSource: source.background,
		});
		const spread = source.pool ? EUROPE_POOL.strengthSpread : 1;
		const places = source.pool
			? await loadPoolNumbers(db, source.competitionSeasonId, gameId)
			: await loadStartPlaces(db, [source]);
		for (const [clubId, { position, clubs }] of places) {
			out.set(clubId, { strengthOffset, position, clubs, spread });
		}
	}
	return out;
}

/** The clubs of the pool by their number, the order of their strength (source key pool:EU:<nr>). */
async function loadPoolNumbers(
	db: DbOrTx,
	competitionSeasonId: number,
	gameId: number | undefined,
): Promise<Map<number, { position: number; clubs: number }>> {
	const rows = await db.execute<{ club_id: number; nr: number }>(
		sql`select distinct m.club_id, split_part(c.source_key, ':', 3)::int as nr
			from dugout_squad_member m join dugout_club c on c.id = m.club_id
			where m.competition_season_id = ${competitionSeasonId}
				${gameId === undefined ? sql`` : sql`and ${hasPlayersIn(gameId)}`}`,
	);
	return new Map(
		rows.map((r) => [r.club_id, { position: r.nr, clubs: rows.length }]),
	);
}
