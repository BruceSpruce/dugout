import {
	CAREER_COUNTRIES,
	type CareerCountry,
	careerLeagueOf,
} from "~/engine/career-leagues";

/** Rows of career leagues split by country (CAREER_COUNTRIES order), each in the given order. */
export function groupByCountry<T extends { leagueApiId: number }>(
	leagues: readonly T[],
): { country: CareerCountry; leagues: T[] }[] {
	return CAREER_COUNTRIES.map((country) => ({
		country,
		leagues: leagues.filter(
			(l) => careerLeagueOf(l.leagueApiId).country === country,
		),
	})).filter((g) => g.leagues.length > 0);
}

/** The league a country opens on: the user's, else the first (the top one). */
export function openingLeague<T extends { own: boolean }>(
	leagues: readonly T[],
): T | undefined {
	return leagues.find((l) => l.own) ?? leagues[0];
}
