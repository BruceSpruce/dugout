import { describe, expect, it } from "vitest";

import { GENERATED_PARAMS, resolveGeneratedParams } from "./generated-params";

const c40 = GENERATED_PARAMS[40];

describe("resolveGeneratedParams", () => {
	it("gives the constants when there is no row", () => {
		expect(resolveGeneratedParams(40, undefined)).toEqual(c40);
	});

	it("gives the constants when stored values are null", () => {
		expect(
			resolveGeneratedParams(40, { strengthBeta: null, logBaseGoals: null }),
		).toEqual(c40);
	});

	it("keeps fitted values", () => {
		expect(
			resolveGeneratedParams(40, { strengthBeta: 0.07, logBaseGoals: -0.2 }),
		).toEqual({ strengthBeta: 0.07, logBaseGoals: -0.2 });
	});

	it("returns null for a league outside the map", () => {
		expect(resolveGeneratedParams(140, undefined)).toEqual({
			strengthBeta: null,
			logBaseGoals: null,
		});
	});

	it("covers exactly the four English tiers", () => {
		expect(Object.keys(GENERATED_PARAMS).map(Number)).toEqual([39, 40, 41, 42]);
	});
});
