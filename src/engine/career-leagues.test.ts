import { describe, expect, it } from "vitest";

import {
	byCareerLeague,
	CAREER_COUNTRIES,
	CAREER_LEAGUES,
	careerLeagueOf,
	careerStrengthOffset,
	countryRank,
	findCareerLeague,
	GENERATED_SQUAD_OFFSET,
	isMarketCountry,
	MARKET_COUNTRIES,
	squadLevelOffset,
} from "./career-leagues";
import { TIER_STRENGTH_OFFSET } from "./tier-strength";

describe("CAREER_LEAGUES", () => {
	it("lists the leagues of England, of Spain, then of the background, with their tiers, in draw order", () => {
		expect(
			CAREER_LEAGUES.map((l) => [l.leagueApiId, l.country, l.tier]),
		).toEqual([
			[39, "England", 1],
			[40, "England", 2],
			[41, "England", 3],
			[42, "England", 4],
			[900001, "England", 5],
			[900002, "England", 5],
			[140, "Spain", 1],
			[141, "Spain", 2],
			[435, "Spain", 3],
			[436, "Spain", 3],
			[875, "Spain", 4],
			[876, "Spain", 4],
			[877, "Spain", 4],
			[878, "Spain", 4],
			[879, "Spain", 4],
			[900011, "Spain", 5],
			[900012, "Spain", 5],
			[900013, "Spain", 5],
			[900014, "Spain", 5],
			[900015, "Spain", 5],
			[135, "Italy", 1],
			[78, "Germany", 1],
			[61, "France", 1],
			[88, "Netherlands", 1],
			[94, "Portugal", 1],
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

describe("strengthOffset", () => {
	it("is set for the background leagues only, weaker leagues never lower, above the Championship", () => {
		const offsets = CAREER_LEAGUES.filter(
			(l) => l.strengthOffset !== undefined,
		).map((l) => [l.country, l.strengthOffset]);
		expect(offsets).toEqual([
			["Italy", 1],
			["Germany", 2],
			["France", 4],
			["Netherlands", 5],
			["Portugal", 5],
		]);
		for (const [, offset] of offsets) {
			expect(offset).toBeLessThan(TIER_STRENGTH_OFFSET[2]);
		}
		for (const l of CAREER_LEAGUES.filter((x) => isMarketCountry(x.country))) {
			expect(l).not.toHaveProperty("strengthOffset");
		}
	});
});

describe("careerStrengthOffset", () => {
	const of = (squadSource: string, englandSource?: string, market = false) =>
		careerStrengthOffset({
			strengthOffset: 4,
			market,
			squadSource,
			englandSource,
		});

	it("adds the squad kind difference only to generated squads next to a real league 39", () => {
		expect(of("generated", "api")).toBe(4 + GENERATED_SQUAD_OFFSET);
		expect(of("api", "api")).toBe(4);
		expect(of("generated", "generated")).toBe(4);
		expect(of("api", "generated")).toBe(4);
		expect(of("generated")).toBe(4);
	});

	it("never adds it to a market country and counts a missing own offset as 0", () => {
		expect(of("generated", "api", true)).toBe(4);
		expect(
			careerStrengthOffset({
				market: true,
				squadSource: "generated",
				englandSource: "api",
			}),
		).toBe(0);
	});
});

describe("MARKET_COUNTRIES", () => {
	it("are the first countries of the registry, the others have one league of tier 1", () => {
		expect(CAREER_COUNTRIES.slice(0, 2)).toEqual([...MARKET_COUNTRIES]);
		expect(CAREER_COUNTRIES.filter(isMarketCountry)).toEqual([
			"England",
			"Spain",
		]);
		for (const country of CAREER_COUNTRIES.slice(2)) {
			expect(
				CAREER_LEAGUES.filter((l) => l.country === country).map((l) => l.tier),
			).toEqual([1]);
		}
		expect(isMarketCountry("Testland")).toBe(false);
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
		// 79: a league that is not loaded at all; 48: a cup, not a league.
		for (const id of [79, 48]) {
			expect(findCareerLeague(id)).toBeUndefined();
			expect(() => careerLeagueOf(id)).toThrow(String(id));
		}
	});
});

describe("byCareerLeague", () => {
	it("keeps the order of the registry, not of the integer keys", () => {
		const record = { 900001: "a", 140: "b", 39: "c", 900011: "d", 61: "e" };
		expect(byCareerLeague(record)).toEqual([
			[39, "c"],
			[900001, "a"],
			[140, "b"],
			[900011, "d"],
			[61, "e"],
		]);
	});

	it("throws for a league outside the career", () => {
		expect(() => byCareerLeague({ 39: 1, 79: 1 })).toThrow("79");
	});
});

describe("countryRank", () => {
	it("puts England first and a league outside the career last", () => {
		expect([39, 900002, 140, 900015, 135, 94, 48].map(countryRank)).toEqual([
			0, 0, 1, 1, 2, 6, 7,
		]);
	});
});

describe("squadLevelOffset", () => {
	it("is the same for a league next to a real league 39, whatever its own squads are", () => {
		const level = (squadSource: string, englandSource: string) =>
			squadLevelOffset({
				strengthOffset: careerStrengthOffset({
					strengthOffset: 4,
					market: false,
					squadSource,
					englandSource,
				}),
				squadSource,
			});
		expect(level("generated", "generated")).toBe(4);
		expect(level("generated", "api")).toBe(4 + GENERATED_SQUAD_OFFSET);
		expect(level("api", "api")).toBe(4 + GENERATED_SQUAD_OFFSET);
	});
});
