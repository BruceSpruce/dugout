// The leagues of the career world with their country and their tier on that country's ladder: the
// single source of both. Pure config.

import type { Tier } from "./tier-strength";

export type CareerCountry = "England";

export type CareerLeague = {
	/** API-Football league id; the pool groups use ids outside its range. */
	leagueApiId: number;
	country: CareerCountry;
	tier: Tier;
};

/** By country, then tier; this order drives the random draws of a career, keep it. */
export const CAREER_LEAGUES: readonly CareerLeague[] = [
	{ leagueApiId: 39, country: "England", tier: 1 },
	{ leagueApiId: 40, country: "England", tier: 2 },
	{ leagueApiId: 41, country: "England", tier: 3 },
	{ leagueApiId: 42, country: "England", tier: 4 },
	{ leagueApiId: 900001, country: "England", tier: 5 },
	{ leagueApiId: 900002, country: "England", tier: 5 },
];

/** Undefined for a league outside the career world. */
export function findCareerLeague(
	leagueApiId: number,
): CareerLeague | undefined {
	return CAREER_LEAGUES.find((l) => l.leagueApiId === leagueApiId);
}

/** Throws for a league outside the career world. */
export function careerLeagueOf(leagueApiId: number): CareerLeague {
	const league = findCareerLeague(leagueApiId);
	if (!league) {
		throw new Error(`league ${leagueApiId} is not a career league`);
	}
	return league;
}
