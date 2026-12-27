import { describe, expect, it } from "vitest";

import { TRAINING_FOCUS_IDS } from "~/engine/player-development";
import { CALENDAR, LEAGUE_CUP_ID, WORLD_STEPS } from "~/engine/world-calendar";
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
	const stepsOf = (
		from: ReturnType<typeof at>,
		next: ReturnType<typeof at>,
		country = "England",
	) => leagueStepsOf(from, next, country);

	it("Spain: no league step at the positions of its play-offs", () => {
		for (const p of [62, 63, 64, 65]) {
			expect(stepsOf(at(p), at(p + 1), "Spain")).toEqual([]);
		}
		expect(stepsOf(at(60), at(61), "Spain")).toEqual([60]);
		expect(stepsOf(at(62), at(63))).toEqual([62]);
	});

	it("covers one step of a plain write", () => {
		expect(stepsOf(at(5), at(6))).toEqual([5]);
	});

	it("covers every step of a write that plays several (steps without matches too)", () => {
		expect(stepsOf(at(8), at(12))).toEqual([8, 9, 10, 11]);
		expect(stepsOf(at(4), at(7))).toEqual([4, 5, 6]);
	});

	it("is empty for a cup write (league-cup p3: cup positions are no league steps)", () => {
		for (const round of [1, 2, 3, 4, 5, 6, 7]) {
			const p = CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, round);
			expect(stepsOf(at(p), at(p + 1))).toEqual([]);
		}
	});

	it("stops at the last league step and is empty for play-off writes", () => {
		const last = CALENDAR.positionOfLeagueStep(WORLD_STEPS);
		const before = CALENDAR.positionOfLeagueStep(WORLD_STEPS - 1);
		const { semi1, semi2, final } = CALENDAR.PLAYOFF_POSITIONS;
		// The FA Cup final sits between the last two league steps.
		expect(stepsOf(at(before), at(semi2))).toEqual([before, last]);
		expect(stepsOf(at(last), at(semi1))).toEqual([last]);
		expect(stepsOf(at(semi1), at(semi2))).toEqual([]);
		expect(stepsOf(at(final), at(CALENDAR.SEASON_END_POSITION))).toEqual([]);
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
