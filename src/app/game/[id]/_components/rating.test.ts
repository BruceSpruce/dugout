import { describe, expect, it } from "vitest";

import { ratingClass } from "./rating";

describe("ratingClass", () => {
	it("colours by the Flashscore bands, blue for the best, grey without a rating", () => {
		expect(
			[5.9, 6.0, 6.9, 7.0, 7.9, 8.0, 10].map((r) => ratingClass(r, false)),
		).toEqual([
			"bg-rating-low",
			"bg-rating-mid",
			"bg-rating-mid",
			"bg-rating-high",
			"bg-rating-high",
			"bg-rating-top",
			"bg-rating-top",
		]);
		expect(ratingClass(6.4, true)).toBe("bg-rating-best");
		expect(ratingClass(null, true)).toBe("bg-rating-none");
	});
});
