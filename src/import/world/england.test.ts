import { describe, expect, it } from "vitest";

import { CAREER_LEAGUES, careerLeagueOf } from "../../engine/career-leagues";
import {
	CAREER_LEAGUE_SIZES,
	CAREER_RULES,
} from "../../engine/season-transition";
import { OPEN_LEAGUES } from "../openfootball/leagues";
import { CAREER_TIERS, careerTierOf, POOL_GROUPS } from "./england";

const ids = (leagues: readonly { leagueApiId: number }[]) =>
	leagues.map((l) => l.leagueApiId);

describe("the career world of England", () => {
	it("covers the English registry with its tiers and pool groups", () => {
		expect(ids([...CAREER_TIERS, ...POOL_GROUPS])).toEqual(
			ids(CAREER_LEAGUES.filter((l) => l.country === "England")),
		);
		for (const l of [...CAREER_TIERS, ...POOL_GROUPS]) {
			expect(l.tier).toBe(careerLeagueOf(l.leagueApiId).tier);
		}
	});

	it("has the countries of the open leagues", () => {
		for (const { leagueApiId } of CAREER_TIERS) {
			const open = OPEN_LEAGUES.find((l) => l.leagueApiId === leagueApiId);
			expect(open?.country).toBe(careerLeagueOf(leagueApiId).country);
		}
	});

	it("has season rules for exactly the registry leagues", () => {
		const world = ids(CAREER_LEAGUES).sort((a, b) => a - b);
		expect(Object.keys(CAREER_RULES).map(Number)).toEqual(world);
		expect(Object.keys(CAREER_LEAGUE_SIZES).map(Number)).toEqual(world);
	});

	it("gives no default tier to a league outside the career", () => {
		expect(() => careerTierOf(79)).toThrow("79");
	});
});
