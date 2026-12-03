import { describe, expect, it } from "vitest";

import { barShares, bestRating, ratingClass } from "./rating";

describe("ratingClass", () => {
	it("colours by the Flashscore bands, blue for the best, grey without a rating", () => {
		expect(
			[5.9, 6.0, 6.9, 7.0, 7.9, 8.0, 10].map((r) => ratingClass(r, false)),
		).toEqual([
			"bg-red-600",
			"bg-orange-500",
			"bg-orange-500",
			"bg-green-500",
			"bg-green-500",
			"bg-green-800",
			"bg-green-800",
		]);
		expect(ratingClass(6.4, true)).toBe("bg-blue-600");
		expect(ratingClass(null, true)).toBe("bg-gray-500");
	});
});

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
