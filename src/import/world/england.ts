// Single source of truth of the career world (England): four tiers backed by API-Football leagues
// and two non-league pool groups with generated clubs. Tiers and countries come from
// engine/career-leagues. Pure config: no DB, no framework.

import { CAREER_LEAGUES, careerLeagueOf } from "../../engine/career-leagues";
import type { Tier } from "../../engine/tier-strength";
import { OPEN_SEASON } from "../openfootball/leagues";

/** Career tiers 1-4: API-Football league id per tier. */
export const CAREER_TIERS: { tier: 1 | 2 | 3 | 4; leagueApiId: number }[] =
	CAREER_LEAGUES.flatMap(({ country, tier, leagueApiId }) =>
		country === "England" && tier !== 5 ? [{ tier, leagueApiId }] : [],
	);

/** Clubs per pool group (and per fixture list: 2 x 23 rounds). */
export const POOL_GROUP_SIZE = 24;

/** Season of the pool (same as the real data: 2024/25). */
export const POOL_SEASON = OPEN_SEASON;

/** Calendar year of season `seasonNo` of a game (its start year, as load-transition's yearOf). */
export const seasonYearOf = (seasonNo: number) => POOL_SEASON + seasonNo - 1;

export type PoolGroup = {
	/** Letter used in source keys: pool:<group>:<nr>. */
	group: string;
	/** leagueApiId outside the API-Football range. */
	leagueApiId: number;
	tier: 5;
	country: "England";
	name: { pl: string; en: string };
};

/** Tier and country of a pool group as the career registry has them. */
function poolLeague(leagueApiId: number) {
	const { tier, country } = careerLeagueOf(leagueApiId);
	return { leagueApiId, tier: tier as PoolGroup["tier"], country };
}

export const POOL_GROUPS: PoolGroup[] = [
	{
		group: "A",
		...poolLeague(900001),
		name: { pl: "Pula spoza ligi A", en: "Non-League A" },
	},
	{
		group: "B",
		...poolLeague(900002),
		name: { pl: "Pula spoza ligi B", en: "Non-League B" },
	},
];

/** Total clubs in the pool. */
export const POOL_SIZE = POOL_GROUPS.length * POOL_GROUP_SIZE;

/**
 * Tier of a career league's squads (strength offset, engine/tier-strength.ts): 1-4 for the
 * leagues, 5 for a pool group. Throws for a league outside the career world.
 */
export function careerTierOf(leagueApiId: number): Tier {
	return careerLeagueOf(leagueApiId).tier;
}
