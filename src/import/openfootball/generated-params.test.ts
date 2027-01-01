import { describe, expect, it } from "vitest";

import { BETA_RANGE } from "~/engine/calibration-fit";
import { CAREER_LEAGUES } from "~/engine/career-leagues";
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
		expect(resolveGeneratedParams(900011, undefined)).toEqual({
			strengthBeta: null,
			logBaseGoals: null,
		});
	});

	it("covers exactly tiers 1-4 of every country", () => {
		const ids = CAREER_LEAGUES.filter((l) => l.tier <= 4).map(
			(l) => l.leagueApiId,
		);
		// Integer keys come out sorted, the registry is in draw order.
		expect(Object.keys(GENERATED_PARAMS).map(Number)).toEqual(
			ids.sort((a, b) => a - b),
		);
	});

	it("keeps every strengthBeta inside the range of the fit", () => {
		for (const [id, p] of Object.entries(GENERATED_PARAMS)) {
			expect(p.strengthBeta, id).toBeGreaterThanOrEqual(BETA_RANGE[0]);
			expect(p.strengthBeta, id).toBeLessThanOrEqual(BETA_RANGE[1]);
		}
	});
});
