import { describe, expect, it } from "vitest";

import { ratingClass } from "./rating";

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
