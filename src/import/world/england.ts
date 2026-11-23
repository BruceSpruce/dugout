// Single source of truth of the career world (England): four tiers backed by API-Football leagues
// and two non-league pool groups with generated clubs. Pure config: no DB, no framework.

import queue from "../../../scripts/league-queue.json";
import { OPEN_SEASON, type OpenLeague } from "../openfootball/leagues";

/**
 * Leagues that exist in the database only through API-Football (no openfootball file). Kept out of
 * OPEN_LEAGUES, which drives open:load, api:link-clubs and the league order. Shape matches OpenLeague
 * (squads:generate reads country, leagueApiId, code).
 */
const API_ONLY_BASE: Omit<OpenLeague, "name">[] = [
	{
		code: "api.41",
		leagueApiId: 41,
		country: "England",
		timeZone: "Europe/London",
	},
	{
		code: "api.42",
		leagueApiId: 42,
		country: "England",
		timeZone: "Europe/London",
	},
];

export const API_ONLY_LEAGUES: OpenLeague[] = API_ONLY_BASE.map((l) => {
	const q = queue.find((e) => e.league === l.leagueApiId);
	if (!q)
		throw new Error(`league ${l.leagueApiId} missing in league-queue.json`);
	return { ...l, name: q.name };
});

/** Career tiers 1-4: API-Football league id per tier. */
export const CAREER_TIERS: { tier: 1 | 2 | 3 | 4; leagueApiId: number }[] = [
	{ tier: 1, leagueApiId: 39 },
	{ tier: 2, leagueApiId: 40 },
	{ tier: 3, leagueApiId: 41 },
	{ tier: 4, leagueApiId: 42 },
];

/** Clubs per pool group (and per fixture list: 2 x 23 rounds). */
export const POOL_GROUP_SIZE = 24;

/** Season of the pool (same as the real data: 2024/25). */
export const POOL_SEASON = OPEN_SEASON;

export type PoolGroup = {
	/** Letter used in source keys: pool:<group>:<nr>. */
	group: string;
	/** leagueApiId outside the API-Football range. */
	leagueApiId: number;
	tier: 5;
	country: "England";
	name: { pl: string; en: string };
};

export const POOL_GROUPS: PoolGroup[] = [
	{
		group: "A",
		leagueApiId: 900001,
		tier: 5,
		country: "England",
		name: { pl: "Pula spoza ligi A", en: "Non-League A" },
	},
	{
		group: "B",
		leagueApiId: 900002,
		tier: 5,
		country: "England",
		name: { pl: "Pula spoza ligi B", en: "Non-League B" },
	},
];

/** Total clubs in the pool. */
export const POOL_SIZE = POOL_GROUPS.length * POOL_GROUP_SIZE;
