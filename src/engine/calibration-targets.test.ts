import { describe, expect, it } from "vitest";

import { calibrationTargetOf } from "./calibration-targets";
import { CAREER_LEAGUES } from "./career-leagues";

describe("calibrationTargetOf", () => {
	it("gives the Spanish tiers 3 and 4 the mean of their tier", () => {
		const tier3 = {
			goalsPerMatch: 2.42,
			homeWinPct: 43,
			drawPct: 32,
			pointsStd: 7.9,
		};
		const tier4 = {
			goalsPerMatch: 2.32,
			homeWinPct: 43,
			drawPct: 27,
			pointsStd: 12.9,
		};
		for (const id of [435, 436]) expect(calibrationTargetOf(id)).toEqual(tier3);
		for (const id of [875, 876, 877, 878, 879])
			expect(calibrationTargetOf(id)).toEqual(tier4);
	});

	it("leaves every other league without a target", () => {
		const others = CAREER_LEAGUES.map((l) => l.leagueApiId).filter(
			(id) => calibrationTargetOf(id) === undefined,
		);
		expect(others).toEqual([
			39, 40, 41, 42, 900001, 900002, 140, 141, 900011, 900012, 900013, 900014,
			900015, 135, 78, 61, 88, 94,
		]);
		// Outside the career world.
		expect(calibrationTargetOf(79)).toBeUndefined();
	});
});
