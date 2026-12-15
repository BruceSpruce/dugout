import { describe, expect, it } from "vitest";
import { matchWeight } from "./coach-points";
import { SCORER_BONUS, scorerAwards } from "./scorer-bonus";

const row = (playerId: number, rank: number, clubId = playerId) => ({
	playerId,
	clubId,
	rank,
});

describe("scorerAwards", () => {
	it("gives 50/40/30/20/10 times the tier weight without ties", () => {
		const w = matchWeight(1);
		const awards = scorerAwards(
			[1, 2, 3, 4, 5, 6].map((r) => row(r, r)),
			1,
		);
		expect(awards.map((a) => a.playerId)).toEqual([1, 2, 3, 4, 5]);
		SCORER_BONUS.places.forEach((p, i) => {
			expect(awards[i]?.points).toBeCloseTo(p * w);
		});
	});

	it("splits places 1-2 between two players tied for the first place", () => {
		const w = matchWeight(1);
		const awards = scorerAwards([row(1, 1), row(2, 1), row(3, 3)], 1);
		expect(awards[0]?.points).toBeCloseTo(45 * w);
		expect(awards[1]?.points).toBeCloseTo(45 * w);
		expect(awards[2]?.points).toBeCloseTo(30 * w);
	});

	it("pools only places up to 5 for a tie of four from place 3", () => {
		const w = matchWeight(1);
		const awards = scorerAwards(
			[row(1, 1), row(2, 2), row(3, 3), row(4, 3), row(5, 3), row(6, 3)],
			1,
		);
		expect(awards).toHaveLength(6);
		for (const a of awards.slice(2)) expect(a.points).toBeCloseTo(15 * w);
	});

	it("gives nothing from rank 6", () => {
		expect(scorerAwards([row(1, 6)], 1)).toEqual([]);
	});

	it("weights by tier", () => {
		const awards = scorerAwards([row(1, 1)], 4);
		expect(awards[0]?.points).toBeCloseTo(50 * 0.01);
	});

	it("returns [] for an empty list", () => {
		expect(scorerAwards([], 1)).toEqual([]);
	});

	it("returns the same club twice as two entries", () => {
		const awards = scorerAwards([row(1, 1, 7), row(2, 2, 7)], 1);
		expect(awards.map((a) => a.clubId)).toEqual([7, 7]);
		expect(awards).toHaveLength(2);
	});
});
