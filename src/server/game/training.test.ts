import { describe, expect, it } from "vitest";

import { TRAINING_FOCUS_IDS } from "~/engine/player-development";
import { focusShares, isTrainingFocus, leagueStepsOf } from "./training";

describe("isTrainingFocus", () => {
	it("accepts every TRAINING_FOCUS_IDS value and nothing else", () => {
		for (const f of TRAINING_FOCUS_IDS) expect(isTrainingFocus(f)).toBe(true);
		for (const f of ["", "Attack", "fitness", 3, null, undefined]) {
			expect(isTrainingFocus(f)).toBe(false);
		}
	});
});

describe("leagueStepsOf", () => {
	const at = (round: number) => ({ seasonNo: 1, round });

	it("covers one step of a plain write", () => {
		expect(leagueStepsOf(at(5), at(6))).toEqual([5]);
	});

	it("covers every step of a write that plays several (steps without matches too)", () => {
		expect(leagueStepsOf(at(3), at(7))).toEqual([3, 4, 5, 6]);
	});

	it("stops at the last league step and is empty for play-off writes", () => {
		expect(leagueStepsOf(at(45), at(48))).toEqual([45, 46]);
		expect(leagueStepsOf(at(46), at(47))).toEqual([46]);
		expect(leagueStepsOf(at(47), at(48))).toEqual([]);
		expect(leagueStepsOf(at(49), at(50))).toEqual([]);
	});
});

describe("focusShares", () => {
	it("gives balanced 1 without rows", () => {
		expect(focusShares([])).toEqual({ balanced: 1 });
	});

	it("counts steps per focus over 46, missing steps as balanced", () => {
		const rows = [
			...Array.from({ length: 23 }, () => ({ focus: "attack" })),
			...Array.from({ length: 10 }, () => ({ focus: "balanced" })),
			...Array.from({ length: 5 }, () => ({ focus: "defense" })),
		];
		const s = focusShares(rows);
		expect(s.attack).toBeCloseTo(23 / 46, 12);
		expect(s.defense).toBeCloseTo(5 / 46, 12);
		expect(s.balanced).toBeCloseTo(18 / 46, 12);
		expect(s.creativity).toBeUndefined();
	});

	it("counts an unknown focus as balanced and honours leagueSteps", () => {
		const s = focusShares(
			[{ focus: "physical" }, { focus: "nonsense" }, { focus: "physical" }],
			4,
		);
		expect(s).toEqual({ physical: 0.5, balanced: 0.5 });
	});

	it("a whole season on one focus gives share 1", () => {
		const rows = Array.from({ length: 46 }, () => ({ focus: "goalkeeping" }));
		expect(focusShares(rows)).toEqual({ goalkeeping: 1, balanced: 0 });
	});
});
