// The leagues of the career world with their country and their tier on that country's ladder: the
// single source of both. Pure config.

import type { Tier } from "./tier-strength";

/**
 * The countries whose clubs share the market of a career: its start, job offers, sackings, hires,
 * transfers and paid training. Every other country plays one top league in the background only.
 */
export const MARKET_COUNTRIES = ["England", "Spain"] as const;
export type MarketCountry = (typeof MARKET_COUNTRIES)[number];

export type CareerCountry =
	| MarketCountry
	| "Italy"
	| "Germany"
	| "France"
	| "Netherlands"
	| "Portugal";

export type CareerLeague = {
	/** API-Football league id; the pool groups use ids outside its range. */
	leagueApiId: number;
	country: CareerCountry;
	tier: Tier;
};

/**
 * By country (England first, those of the background last), then tier; this order drives the random
 * draws of a career, keep it.
 */
export const CAREER_LEAGUES: readonly CareerLeague[] = [
	{ leagueApiId: 39, country: "England", tier: 1 },
	{ leagueApiId: 40, country: "England", tier: 2 },
	{ leagueApiId: 41, country: "England", tier: 3 },
	{ leagueApiId: 42, country: "England", tier: 4 },
	{ leagueApiId: 900001, country: "England", tier: 5 },
	{ leagueApiId: 900002, country: "England", tier: 5 },
	{ leagueApiId: 140, country: "Spain", tier: 1 },
	{ leagueApiId: 141, country: "Spain", tier: 2 },
	{ leagueApiId: 435, country: "Spain", tier: 3 },
	{ leagueApiId: 436, country: "Spain", tier: 3 },
	{ leagueApiId: 875, country: "Spain", tier: 4 },
	{ leagueApiId: 876, country: "Spain", tier: 4 },
	{ leagueApiId: 877, country: "Spain", tier: 4 },
	{ leagueApiId: 878, country: "Spain", tier: 4 },
	{ leagueApiId: 879, country: "Spain", tier: 4 },
	{ leagueApiId: 900011, country: "Spain", tier: 5 },
	{ leagueApiId: 900012, country: "Spain", tier: 5 },
	{ leagueApiId: 900013, country: "Spain", tier: 5 },
	{ leagueApiId: 900014, country: "Spain", tier: 5 },
	{ leagueApiId: 900015, country: "Spain", tier: 5 },
	{ leagueApiId: 135, country: "Italy", tier: 1 },
	{ leagueApiId: 78, country: "Germany", tier: 1 },
	{ leagueApiId: 61, country: "France", tier: 1 },
	{ leagueApiId: 88, country: "Netherlands", tier: 1 },
	{ leagueApiId: 94, country: "Portugal", tier: 1 },
];

/** The countries of the career world in the order of CAREER_LEAGUES. */
export const CAREER_COUNTRIES: readonly CareerCountry[] = [
	...new Set(CAREER_LEAGUES.map((l) => l.country)),
];

/** Whether the clubs of a country take part in the market (MARKET_COUNTRIES). */
export const isMarketCountry = (country: string): country is MarketCountry =>
	(MARKET_COUNTRIES as readonly string[]).includes(country);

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

/**
 * The entries of a record keyed by league api id in the order of CAREER_LEAGUES. Object.entries
 * sorts integer keys, which would put La Liga (140) before the English pool (900001). Throws for a
 * key outside the career world.
 */
export function byCareerLeague<T>(
	record: Readonly<Record<number, T>>,
): [leagueApiId: number, value: T][] {
	for (const key of Object.keys(record)) careerLeagueOf(Number(key));
	return CAREER_LEAGUES.flatMap(({ leagueApiId }): [number, T][] => {
		const value = record[leagueApiId];
		return value === undefined ? [] : [[leagueApiId, value]];
	});
}

/** Place of a league's country in CAREER_LEAGUES (England 0); last for a league outside the world. */
export function countryRank(leagueApiId: number): number {
	const country = findCareerLeague(leagueApiId)?.country;
	return country === undefined
		? CAREER_COUNTRIES.length
		: CAREER_COUNTRIES.indexOf(country);
}
