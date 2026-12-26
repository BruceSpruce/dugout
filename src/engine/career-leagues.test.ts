import { describe, expect, it } from "vitest";

import {
	CAREER_LEAGUES,
	careerLeagueOf,
	findCareerLeague,
} from "./career-leagues";

describe("CAREER_LEAGUES", () => {
	it("lists the leagues of England with their tiers, in draw order", () => {
		expect(
			CAREER_LEAGUES.map((l) => [l.leagueApiId, l.country, l.tier]),
		).toEqual([
			[39, "England", 1],
			[40, "England", 2],
			[41, "England", 3],
			[42, "England", 4],
			[900001, "England", 5],
			[900002, "England", 5],
		]);
	});

	it("has unique league ids", () => {
		const ids = CAREER_LEAGUES.map((l) => l.leagueApiId);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it("has tiers without a gap from 1 in every country", () => {
		for (const country of new Set(CAREER_LEAGUES.map((l) => l.country))) {
			const tiers = [
				...new Set(
					CAREER_LEAGUES.filter((l) => l.country === country).map(
						(l) => l.tier,
					),
				),
			].sort((a, b) => a - b);
			expect(tiers).toEqual(tiers.map((_, i) => i + 1));
		}
	});
});

describe("careerLeagueOf", () => {
	it("returns the entry of a career league", () => {
		expect(careerLeagueOf(41)).toEqual({
			leagueApiId: 41,
			country: "England",
			tier: 3,
		});
		expect(findCareerLeague(41)).toEqual(careerLeagueOf(41));
	});

	it("throws for a league outside the career", () => {
		// 140: an imported league without a career; 48: a cup, not a league.
		for (const id of [140, 48]) {
			expect(findCareerLeague(id)).toBeUndefined();
			expect(() => careerLeagueOf(id)).toThrow(String(id));
		}
	});
});
