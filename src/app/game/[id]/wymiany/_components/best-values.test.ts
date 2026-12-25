import { describe, expect, it } from "vitest";
import { bestValueIndexes } from "./best-values";

describe("bestValueIndexes", () => {
	it("gives the highest value, the first column included", () => {
		expect(bestValueIndexes("pace", [70, 60, 65])).toEqual([0]);
		expect(bestValueIndexes("pace", [50, 60, 65])).toEqual([2]);
	});

	it("gives every tied column", () => {
		expect(bestValueIndexes("pace", [70, 60, 70])).toEqual([0, 2]);
	});

	it("gives nothing when all are equal or there is one column", () => {
		expect(bestValueIndexes("pace", [70, 70, 70])).toEqual([]);
		expect(bestValueIndexes("pace", [70])).toEqual([]);
		expect(bestValueIndexes("pace", [])).toEqual([]);
	});

	it("takes the lowest injury proneness", () => {
		expect(bestValueIndexes("injuryProneness", [40, 20, 30])).toEqual([1]);
		expect(bestValueIndexes("injuryProneness", [20, 40, 20])).toEqual([0, 2]);
	});

	it("compares at one decimal, as shown", () => {
		expect(bestValueIndexes("pace", [70.04, 69.96, 60])).toEqual([0, 1]);
		expect(bestValueIndexes("pace", [70.04, 69.96])).toEqual([]);
		expect(bestValueIndexes("pace", [70.06, 70])).toEqual([0]);
	});
});
