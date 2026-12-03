import { describe, expect, it } from "vitest";

import { barShares, bestRating } from "./rating";

describe("bestRating", () => {
	it("is the highest set rating, null without any", () => {
		expect(bestRating([6.5, null, 7.8, 7.1])).toBe(7.8);
		expect(bestRating([null, null])).toBeNull();
		expect(bestRating([])).toBeNull();
	});
});

describe("barShares", () => {
	it("splits the sum, 0 and 0 for nothing", () => {
		expect(barShares(3, 1)).toEqual({ home: 75, away: 25 });
		expect(barShares(0, 4)).toEqual({ home: 0, away: 100 });
		expect(barShares(0, 0)).toEqual({ home: 0, away: 0 });
		expect(barShares(1, 2)).toEqual({ home: 33, away: 67 });
	});
});
