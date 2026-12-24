import { describe, expect, it } from "vitest";

import { type ClubRatingRow, seasonRatingsOf } from "./load-season";

const row = (over: Partial<ClubRatingRow>): ClubRatingRow => ({
	playerId: 1,
	playerName: "Smith",
	clubId: 10,
	ratedApps: 1,
	ratingTenthsSum: 70,
	lastStep: 1,
	lastFixtureId: 1,
	...over,
});

describe("seasonRatingsOf", () => {
	it("gives a player with two clubs one row under the club of his latest match", () => {
		const rows = [
			row({ clubId: 20, ratedApps: 3, ratingTenthsSum: 200, lastStep: 40 }),
			row({ clubId: 10, ratedApps: 10, ratingTenthsSum: 700, lastStep: 30 }),
		];
		for (const input of [rows, [...rows].reverse()]) {
			expect(seasonRatingsOf(input)).toEqual([
				{
					playerId: 1,
					playerName: "Smith",
					clubId: 20,
					ratedApps: 13,
					ratingTenthsSum: 900,
				},
			]);
		}
	});

	it("takes the club of an unrated latest match and drops a player without ratings", () => {
		const out = seasonRatingsOf([
			row({ clubId: 10, lastStep: 5 }),
			row({ clubId: 20, ratedApps: 0, ratingTenthsSum: 0, lastStep: 9 }),
			row({ playerId: 2, ratedApps: 0, ratingTenthsSum: 0 }),
		]);
		expect(out).toMatchObject([{ playerId: 1, clubId: 20, ratedApps: 1 }]);
	});
});
