import { describe, expect, it } from "vitest";

import {
	deltaClass,
	deltaFormat,
	effectClass,
	effectFormat,
	roundPoints,
} from "./points-format";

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
		expect(deltaClass(0.2)).toContain("text-success");
		expect(deltaClass(-0.2)).toContain("text-danger");
		expect(deltaClass(-0.04)).toBe(deltaClass(0));
	});
});

describe("roundPoints", () => {
	it("keeps one decimal and drops the negative zero", () => {
		expect(roundPoints(12.66)).toBe(12.7);
		expect(Object.is(roundPoints(-0.02), 0)).toBe(true);
	});
});

describe("effectFormat", () => {
	const effect = (locale: string, x: number) =>
		new Intl.NumberFormat(locale, effectFormat).format(x);

	it("signs the effect with one decimal in the locale's format", () => {
		expect(effect("en", 0.4)).toBe("+0.4");
		expect(effect("en", -1)).toBe("-1.0");
		expect(effect("pl", 0.4)).toBe("+0,4");
		expect(effect("pl", -1)).toBe("-1,0");
	});

	it("shows an effect rounding to zero without a sign, in neutral colour", () => {
		expect(effect("en", 0)).toBe("0.0");
		expect(effect("pl", -0.04)).toBe("0,0");
		expect(effectClass(-0.04)).toBe(effectClass(0));
		expect(effectClass(0.4)).toContain("text-success");
		expect(effectClass(-0.4)).toContain("text-danger");
	});
});
