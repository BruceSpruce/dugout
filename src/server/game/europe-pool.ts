// The European pool in a career (src/import/world/europe-pool.ts): clubs without a league, a coach,
// goals or fixtures. Their competition has no matches, so its clubs are read from the squads of the
// imported season, never from fixtures. Thin SQL.

import { type SQL, sql } from "drizzle-orm";

import { POOL_SEASON } from "~/import/world/england";
import { EUROPE_POOL } from "~/import/world/europe-pool";
import type { DbOrTx } from "~/server/db/types";
import { MIN_SQUAD_SIZE } from "./leagues";

/**
 * The imported competition season of the pool a new career takes; null when it is not loaded or a
 * club of it has too few players.
 */
export async function loadPoolSeason(db: DbOrTx): Promise<number | null> {
	const rows = await db.execute<{ id: number; clubs: number; full: number }>(
		sql`select cs.id, count(*)::int as clubs,
				(count(*) filter (where q.n >= ${MIN_SQUAD_SIZE}))::int as full
			from dugout_competition_season cs
			join (
				select competition_season_id, club_id, count(*) as n
				from dugout_squad_member group by competition_season_id, club_id
			) q on q.competition_season_id = cs.id
			where cs.league_api_id = ${EUROPE_POOL.leagueApiId} and cs.season = ${POOL_SEASON}
				and cs.squad_source = 'generated' and cs.game_id is null
			group by cs.id`,
	);
	const pool = rows[0];
	return pool && pool.clubs >= EUROPE_POOL.size && pool.full === pool.clubs
		? pool.id
		: null;
}

/**
 * Whether club `m.club_id` has players in the game: the squads of the pool are shared by all careers,
 * so a club appended to the pool later must stay out of those that began without it.
 */
export const hasPlayersIn = (gameId: number): SQL =>
	sql`exists (
		select 1 from dugout_game_player_attributes a
		where a.game_id = ${gameId} and a.club_id = m.club_id
	)`;

export type PoolClubInfo = { tier: number; country: string };

/**
 * The pool clubs of a career with their tier and own country, in every season of it; empty for a
 * career created before the pool. A club appended to the pool after the career began is not in it.
 */
export async function loadPoolClubs(
	db: DbOrTx,
	gameId: number,
): Promise<Map<number, PoolClubInfo>> {
	const rows = await db.execute<{
		club_id: number;
		tier: number;
		country: string | null;
	}>(
		sql`select distinct m.club_id, gc.tier, c.country
			from dugout_game_competition gc
			join dugout_squad_member m on m.competition_season_id = gc.competition_season_id
			join dugout_club c on c.id = m.club_id
			where gc.game_id = ${gameId} and gc.stage = 'pool'
				and ${hasPlayersIn(gameId)}`,
	);
	return new Map(
		rows.map((r) => [
			r.club_id,
			{ tier: r.tier, country: r.country ?? EUROPE_POOL.country },
		]),
	);
}
