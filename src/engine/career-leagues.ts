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
	/**
	 * Percentile points taken off the squads of this league on top of TIER_STRENGTH_OFFSET, as the
	 * attributes are percentiles within one league; absent = 0. See the values of CAREER_LEAGUES.
	 */
	strengthOffset?: number;
};

/**
 * By country (England first, those of the background last), then tier; this order drives the random
 * draws of a career, keep it.
 *
 * strengthOffset of the background leagues, measured 2027-01-01 on the squads of 2024/25, mean best
 * eleven of the clubs on generated / real (api) squads: England 67.7 / 61.0, Italy 66.8 / 59.5,
 * Germany 66.0 / 58.5, France 63.8 / 55.9, Portugal 63.1 / 55.6, Netherlands 62.9 / 54.9,
 * Championship 60.3 / 54.9. The two kinds of squads are not on one scale, see GENERATED_SQUAD_OFFSET.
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
	{ leagueApiId: 135, country: "Italy", tier: 1, strengthOffset: 1 },
	{ leagueApiId: 78, country: "Germany", tier: 1, strengthOffset: 2 },
	{ leagueApiId: 61, country: "France", tier: 1, strengthOffset: 4 },
	{ leagueApiId: 88, country: "Netherlands", tier: 1, strengthOffset: 5 },
	{ leagueApiId: 94, country: "Portugal", tier: 1, strengthOffset: 5 },
];

/**
 * Percentile points that bring generated squads down to real ones: the best elevens of the five
 * background leagues are 7.3-8.0 points stronger on generated squads (measured 2027-01-01 at equal
 * offsets), and one percentile point takes about 0.96 off a best eleven.
 */
export const GENERATED_SQUAD_OFFSET = 8;

/**
 * Strength offset of a squad source in a career (on top of its tier's): its own `strengthOffset`
 * and, for generated squads outside the market in a world whose Premier League has real squads,
 * GENERATED_SQUAD_OFFSET. The market countries never get it. `squadSource` and `englandSource` are
 * those of the career's own season 1, so the answer holds for its whole life.
 */
export function careerStrengthOffset(source: {
	strengthOffset?: number;
	/** Whether its clubs take part in the market (isMarketCountry). */
	market: boolean;
	/** competition_season.squad_source: "generated" or "api". */
	squadSource: string;
	/** squad_source of the career's league 39; undefined when it has none. */
	englandSource: string | undefined;
}): number {
	const own = source.strengthOffset ?? 0;
	const mixed =
		!source.market &&
		source.squadSource === "generated" &&
		source.englandSource === "api";
	return mixed ? own + GENERATED_SQUAD_OFFSET : own;
}

/**
 * A strength offset of careerStrengthOffset on the scale of generated squads: real squads are
 * GENERATED_SQUAD_OFFSET weaker at the same offset. Two squad sources with the same value here have
 * equally strong clubs, which is what the academies follow.
 */
export const squadLevelOffset = (source: {
	strengthOffset: number;
	squadSource: string;
}): number =>
	source.strengthOffset +
	(source.squadSource === "api" ? GENERATED_SQUAD_OFFSET : 0);

/**
 * League id of the European pool (src/import/world/europe-pool.ts): 100 clubs that play no league, so
 * it is not in CAREER_LEAGUES and findCareerLeague does not know it.
 */
export const EUROPE_POOL_ID = 900101;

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
