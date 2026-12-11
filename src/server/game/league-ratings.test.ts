import { describe, expect, it } from "vitest";

import { leagueRatings, ratingsMinApps } from "./league-ratings";

const row = (
	playerId: number,
	name: string,
	ratedApps: number,
	avgTenths: number,
) => ({
	playerId,
	playerName: name,
	clubId: 1,
	ratedApps,
	ratingTenthsSum: ratedApps * avgTenths,
});

describe("leagueRatings", () => {
	it("threshold: 1 at round 0, 1 at round 3, 10 at round 30", () => {
		expect(ratingsMinApps(0)).toBe(1);
		expect(ratingsMinApps(3)).toBe(1);
		expect(ratingsMinApps(4)).toBe(2);
		expect(ratingsMinApps(30)).toBe(10);
		expect(ratingsMinApps(46)).toBe(10);
	});

	it("drops players below the threshold", () => {
		const rows = [row(1, "A", 9, 70), row(2, "B", 10, 65)];
		expect(leagueRatings(rows, 30).map((r) => r.playerId)).toEqual([2]);
		expect(leagueRatings(rows, 3).map((r) => r.playerId)).toEqual([1, 2]);
		expect(leagueRatings(rows, 0)).toHaveLength(2);
	});

	it("averages in rating units", () => {
		expect(leagueRatings([row(1, "A", 4, 68)], 12)[0]?.avg).toBeCloseTo(6.8);
	});

	it("ties: more rated matches first, then name", () => {
		const rows = [
			row(1, "Zed", 5, 70),
			row(2, "Abe", 5, 70),
			row(3, "Mid", 8, 70),
			row(4, "Top", 5, 75),
		];
		expect(leagueRatings(rows, 15).map((r) => r.name)).toEqual([
			"Top",
			"Mid",
			"Abe",
			"Zed",
		]);
	});
});
