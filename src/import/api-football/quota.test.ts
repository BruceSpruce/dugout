import { describe, expect, it } from "vitest";

import { dailyBudget, parseQuota } from "./quota";

const status = (requests: unknown) => ({
	response: { requests },
	errors: [],
});

describe("parseQuota", () => {
	it("reads limit_day and current from /status", () => {
		expect(parseQuota(status({ current: 12, limit_day: 100 }))).toEqual({
			limitDay: 100,
			usedToday: 12,
		});
	});

	it("returns null when the response has no counters", () => {
		expect(parseQuota(status({}))).toBeNull();
		expect(parseQuota(status(undefined))).toBeNull();
		expect(parseQuota({ response: [], errors: [] })).toBeNull();
		expect(parseQuota(status({ current: "x", limit_day: 100 }))).toBeNull();
	});
});

describe("dailyBudget", () => {
	it("is the quota left minus the margin, capped", () => {
		expect(dailyBudget({ limitDay: 100, usedToday: 0 })).toBe(95);
		expect(dailyBudget({ limitDay: 100, usedToday: 40 })).toBe(55);
		expect(dailyBudget({ limitDay: 100, usedToday: 40 }, 30)).toBe(30);
		expect(dailyBudget({ limitDay: 100, usedToday: 40 }, 95, 0)).toBe(60);
	});

	it("is never negative", () => {
		expect(dailyBudget({ limitDay: 100, usedToday: 98 })).toBe(0);
		expect(dailyBudget({ limitDay: 100, usedToday: 150 })).toBe(0);
	});

	it("falls back to the cap when the quota is unknown", () => {
		expect(dailyBudget(null)).toBe(95);
		expect(dailyBudget(null, 40)).toBe(40);
		expect(dailyBudget({ limitDay: Number.NaN, usedToday: 0 })).toBe(95);
	});

	it("uses 95 when the cap is NaN", () => {
		expect(dailyBudget(null, Number.NaN)).toBe(95);
		expect(dailyBudget({ limitDay: 100, usedToday: 0 }, Number.NaN)).toBe(95);
	});
});
