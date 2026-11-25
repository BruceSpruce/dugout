import { describe, expect, it } from "vitest";

import { deltaClass, deltaFormat, roundPoints } from "./points-format";

const shown = (delta: number) =>
	new Intl.NumberFormat("en", deltaFormat(delta)).format(delta);

describe("deltaFormat", () => {
	it("signs the delta, one decimal below 10 and none from 10", () => {
		expect(
			[2.34, -2.35001, 2, 9.94, 9.96, -10, 123.4, -199.6].map(shown),
		).toEqual(["+2.3", "-2.4", "+2.0", "+9.9", "+10", "-10", "+123", "-200"]);
	});

	it("shows a delta rounding to zero without a sign", () => {
		expect([0, 0.04, -0.04].map(shown)).toEqual(["0.0", "0.0", "0.0"]);
	});
});

describe("deltaClass", () => {
	it("is green for a gain, red for a loss, neutral for a shown zero", () => {
		expect(deltaClass(0.2)).toContain("green-400");
		expect(deltaClass(-0.2)).toContain("red");
		expect(deltaClass(-0.04)).toBe(deltaClass(0));
	});
});

describe("roundPoints", () => {
	it("keeps one decimal and drops the negative zero", () => {
		expect(roundPoints(12.66)).toBe(12.7);
		expect(Object.is(roundPoints(-0.02), 0)).toBe(true);
	});
});
