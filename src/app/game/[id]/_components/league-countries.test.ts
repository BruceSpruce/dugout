import { describe, expect, it } from "vitest";

import { CAREER_LEAGUES } from "~/engine/career-leagues";
import { groupByCountry, openingLeague } from "./league-countries";

describe("groupByCountry", () => {
	it("splits the world into countries, England first, the background last, leagues in order", () => {
		const groups = groupByCountry(CAREER_LEAGUES);
		expect(groups.map((g) => g.country)).toEqual([
			"England",
			"Spain",
			"Italy",
			"Germany",
			"France",
			"Netherlands",
			"Portugal",
		]);
		expect(groups.flatMap((g) => g.leagues)).toEqual(CAREER_LEAGUES);
	});

	it("gives one group for a career of one country", () => {
		const england = CAREER_LEAGUES.filter((l) => l.country === "England");
		expect(groupByCountry(england)).toEqual([
			{ country: "England", leagues: england },
		]);
	});
});

describe("openingLeague", () => {
	it("is the user's league in his country and the top league elsewhere", () => {
		const league = (leagueApiId: number, own = false) => ({ leagueApiId, own });
		const own = league(42, true);
		expect(openingLeague([league(39), own])).toBe(own);
		expect(openingLeague([league(140), league(141)])?.leagueApiId).toBe(140);
		expect(openingLeague([])).toBeUndefined();
	});
});
