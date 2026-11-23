import { describe, expect, it } from "vitest";

import {
	nextOwnStep,
	roundAtStep,
	roundsAtStep,
	stepOfRound,
	WORLD_STEPS,
} from "./world-calendar";

const ALL_STEPS = Array.from({ length: WORLD_STEPS }, (_, i) => i + 1);

describe("world-calendar", () => {
	it("46 kolejek: krok = kolejka", () => {
		expect(WORLD_STEPS).toBe(46);
		for (const s of ALL_STEPS) {
			expect(stepOfRound(s, 46)).toBe(s);
			expect(roundsAtStep(s, 46)).toEqual([s]);
		}
	});

	it("PL 38 kolejek: 8 krokow pauzy, kazda kolejka raz, ostatnia w kroku 46", () => {
		const played = ALL_STEPS.map((s) => roundsAtStep(s, 38));
		expect(played.filter((r) => r.length === 0)).toHaveLength(8);
		expect(played.every((r) => r.length <= 1)).toBe(true);
		expect(played.flat()).toEqual(Array.from({ length: 38 }, (_, i) => i + 1));
		expect(stepOfRound(38, 38)).toBe(46);
		expect(roundsAtStep(46, 38)).toEqual([38]);
		// Round 1 is in step 2: PL pauses in step 1.
		expect(roundsAtStep(1, 38)).toEqual([]);
		expect(stepOfRound(1, 38)).toBe(2);
		for (const s of ALL_STEPS) {
			for (const r of roundsAtStep(s, 38)) expect(stepOfRound(r, 38)).toBe(s);
		}
	});

	it("ostatnia kolejka kazdej ligi wypada w kroku 46", () => {
		for (let r = 1; r <= 46; r++) {
			expect(stepOfRound(r, r)).toBe(46);
			expect(roundsAtStep(46, r)).toEqual([r]);
		}
	});

	it("nextOwnStep: najblizszy krok >= step z meczem ligi", () => {
		expect(nextOwnStep(1, 46)).toBe(1);
		expect(nextOwnStep(1, 38)).toBe(2);
		expect(nextOwnStep(46, 38)).toBe(46);
		for (const s of ALL_STEPS) {
			const t = nextOwnStep(s, 38);
			expect(t).toBeGreaterThanOrEqual(s);
			expect(roundsAtStep(t, 38)).toHaveLength(1);
			for (let k = s; k < t; k++) expect(roundsAtStep(k, 38)).toEqual([]);
		}
		expect(() => nextOwnStep(0, 38)).toThrow();
		expect(() => nextOwnStep(47, 38)).toThrow();
	});

	it("roundAtStep: biezaca kolejka ligi w kroku", () => {
		expect(roundAtStep(1, 38)).toBe(1);
		expect(roundAtStep(2, 38)).toBe(1);
		expect(roundAtStep(3, 38)).toBe(2);
		expect(roundAtStep(46, 38)).toBe(38);
		expect(roundAtStep(10, 46)).toBe(10);
		for (const s of ALL_STEPS) {
			const r = roundAtStep(s, 38);
			expect(stepOfRound(r, 38)).toBe(nextOwnStep(s, 38));
		}
	});
});
