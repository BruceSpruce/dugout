import { describe, expect, it } from "vitest";

import {
	CALENDAR,
	CUP_AFTER_LEAGUE_STEPS,
	CUP_ROUNDS,
	calendarOf,
	isWinterWindowWrite,
	nextOwnStep,
	roundAtStep,
	roundsAtStep,
	stepOfRound,
	WINTER_WINDOW_AFTER_LEAGUE_STEP,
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

describe("pozycje sezonu z pucharem (league-cup p1)", () => {
	const CUP = calendarOf(CUP_AFTER_LEAGUE_STEPS);
	const EMPTY = calendarOf([]);
	const POSITIONS = Array.from({ length: 60 }, (_, i) => i);

	it("sloty pucharu: rundy na pozycjach 3, 7, 12, 19, 27, 36, 43; baraze 54-56; koniec 57", () => {
		expect(CUP_ROUNDS).toBe(7);
		expect(CUP_AFTER_LEAGUE_STEPS).toHaveLength(CUP_ROUNDS);
		const cups = [3, 7, 12, 19, 27, 36, 43];
		expect(cups.map((p) => CUP.cupRoundOf(p))).toEqual([1, 2, 3, 4, 5, 6, 7]);
		expect([1, 2, 3, 4, 5, 6, 7].map((k) => CUP.positionOfCupRound(k))).toEqual(
			cups,
		);
		expect(CUP.PLAYOFF_POSITIONS).toEqual({ semi1: 54, semi2: 55, final: 56 });
		expect(CUP.SEASON_END_POSITION).toBe(57);
		expect([53, 54, 55, 56, 57].map((p) => CUP.playoffRoundOf(p))).toEqual([
			null,
			1,
			2,
			3,
			null,
		]);
		expect(CUP.positionOfLeagueStep(46)).toBe(53);
		expect([1, 2, 3].map((r) => CUP.positionOfPlayoffRound(r))).toEqual([
			54, 55, 56,
		]);
		expect(() => CUP.positionOfPlayoffRound(0)).toThrow();
		expect(() => CUP.positionOfPlayoffRound(4)).toThrow();
		for (const p of POSITIONS) {
			const kinds = [
				CUP.leagueStepOf(p) !== null,
				CUP.cupRoundOf(p) !== null,
				CUP.playoffRoundOf(p) !== null,
				p === CUP.SEASON_END_POSITION,
			].filter(Boolean);
			expect(kinds.length, `position ${p}`).toBe(p >= 1 && p <= 57 ? 1 : 0);
			expect(CUP.isLeaguePosition(p)).toBe(CUP.leagueStepOf(p) !== null);
			if (!cups.includes(p)) expect(CUP.cupRoundOf(p)).toBeNull();
		}
		expect(() => CUP.positionOfCupRound(0)).toThrow();
		expect(() => CUP.positionOfCupRound(8)).toThrow();
	});

	it("pozycja <-> krok ligi w obie strony; pozycje 1-2 bez zmian", () => {
		expect(CUP.positionOfLeagueStep(1)).toBe(1);
		expect(CUP.positionOfLeagueStep(2)).toBe(2);
		expect(CUP.positionOfLeagueStep(3)).toBe(4);
		for (const s of ALL_STEPS) {
			const p = CUP.positionOfLeagueStep(s);
			expect(CUP.leagueStepOf(p)).toBe(s);
			expect(CUP.cupRoundOf(p)).toBeNull();
		}
		const leaguePositions = POSITIONS.filter((p) => CUP.isLeaguePosition(p));
		expect(leaguePositions).toHaveLength(WORLD_STEPS);
		for (const p of leaguePositions) {
			expect(CUP.positionOfLeagueStep(CUP.leagueStepOf(p) ?? 0)).toBe(p);
		}
		expect(() => CUP.positionOfLeagueStep(0)).toThrow();
		expect(() => CUP.positionOfLeagueStep(47)).toThrow();
	});

	it("liga 38 i 46 kolejek gra W kroku kazdego slotu pucharu", () => {
		for (const rounds of [38, 46]) {
			for (const s of CUP_AFTER_LEAGUE_STEPS) {
				expect(
					roundsAtStep(s, rounds),
					`${rounds} rounds, step ${s}`,
				).toHaveLength(1);
			}
		}
	});

	it("liga 38 i 46 kolejek: nextOwnPosition z kazdej pozycji ligi nie rzuca i nie przekracza pucharu", () => {
		const leaguePositions = POSITIONS.filter((p) => CUP.isLeaguePosition(p));
		expect(leaguePositions).toHaveLength(WORLD_STEPS);
		for (const rounds of [38, 46]) {
			for (const p of leaguePositions) {
				const s = CUP.leagueStepOf(p) ?? 0;
				const next = CUP.nextOwnPosition(p, rounds);
				expect(next).toBe(CUP.positionOfLeagueStep(nextOwnStep(s, rounds)));
				for (let q = p; q <= next; q++) expect(CUP.cupRoundOf(q)).toBeNull();
			}
		}
	});

	it("nextOwnPosition rzuca tylko, gdy slot jest krokiem pauzy ligi (kalendarz syntetyczny)", () => {
		// PL pauses in step 29: a slot there would leave position 29 + 5 before the cup round.
		expect(roundsAtStep(29, 38)).toEqual([]);
		const paused = calendarOf([2, 5, 9, 15, 22, 29, 36]);
		const p = paused.positionOfLeagueStep(29);
		expect(paused.cupRoundOf(p + 1)).toBe(6);
		expect(() => paused.nextOwnPosition(p, 38)).toThrow(/next cup round/);
		expect(paused.nextOwnPosition(p, 46)).toBe(p);
	});

	it("nextOwnPosition: tylko z pozycji ligi, nie przekracza rundy pucharu", () => {
		expect(CUP.nextOwnPosition(1, 38)).toBe(2);
		expect(CUP.nextOwnPosition(4, 46)).toBe(4);
		expect(() => CUP.nextOwnPosition(3, 38)).toThrow();
		expect(() => CUP.nextOwnPosition(54, 38)).toThrow();
		// A league of 4 rounds plays in steps 12, 23, 35, 46: from step 3 it would cross cup round 2.
		expect(() => CUP.nextOwnPosition(CUP.positionOfLeagueStep(3), 4)).toThrow();
	});

	it("wariant [] to dzisiejsze numery krokow", () => {
		expect(EMPTY.PLAYOFF_POSITIONS).toEqual({
			semi1: 47,
			semi2: 48,
			final: 49,
		});
		expect(EMPTY.SEASON_END_POSITION).toBe(50);
		for (const p of POSITIONS) {
			expect(EMPTY.playoffRoundOf(p)).toBe(p >= 47 && p <= 49 ? p - 46 : null);
			expect(EMPTY.cupRoundOf(p)).toBeNull();
			expect(EMPTY.leagueStepOf(p)).toBe(p >= 1 && p <= WORLD_STEPS ? p : null);
		}
		for (const s of ALL_STEPS) {
			expect(EMPTY.positionOfLeagueStep(s)).toBe(s);
			for (const rounds of [4, 38, 46]) {
				expect(EMPTY.nextOwnPosition(s, rounds)).toBe(nextOwnStep(s, rounds));
			}
		}
		expect(() => EMPTY.positionOfCupRound(1)).toThrow();
		expect(EMPTY.playoffRoundOf(47.5)).toBeNull();
		expect([1, 2, 3].map((r) => EMPTY.positionOfPlayoffRound(r))).toEqual([
			47, 48, 49,
		]);
	});

	it("aktywny kalendarz (league-cup p3) ma sloty pucharu", () => {
		expect(CALENDAR.cupAfter).toEqual(CUP_AFTER_LEAGUE_STEPS);
		expect(CALENDAR.PLAYOFF_POSITIONS).toEqual(CUP.PLAYOFF_POSITIONS);
		expect(CALENDAR.SEASON_END_POSITION).toBe(57);
		for (const p of POSITIONS) {
			expect(CALENDAR.cupRoundOf(p)).toBe(CUP.cupRoundOf(p));
			expect(CALENDAR.leagueStepOf(p)).toBe(CUP.leagueStepOf(p));
			expect(CALENDAR.playoffRoundOf(p)).toBe(CUP.playoffRoundOf(p));
		}
	});

	it("upcomingLeagueStep: krok ligi, po rundzie pucharu nastepny, po lidze 47", () => {
		expect(CUP.upcomingLeagueStep(2)).toBe(2);
		expect(CUP.upcomingLeagueStep(3)).toBe(3);
		expect(CUP.upcomingLeagueStep(4)).toBe(3);
		expect(CUP.upcomingLeagueStep(43)).toBe(37);
		expect(CUP.upcomingLeagueStep(53)).toBe(WORLD_STEPS);
		for (const p of [54, 56, 57]) {
			expect(CUP.upcomingLeagueStep(p)).toBe(WORLD_STEPS + 1);
		}
		for (const s of ALL_STEPS) {
			expect(CUP.upcomingLeagueStep(CUP.positionOfLeagueStep(s))).toBe(s);
			expect(EMPTY.upcomingLeagueStep(s)).toBe(s);
		}
		for (const k of [1, 2, 3, 4, 5, 6, 7]) {
			const p = CUP.positionOfCupRound(k);
			expect(CUP.upcomingLeagueStep(p)).toBe(CUP.leagueStepOf(p + 1));
		}
		expect(() => CUP.upcomingLeagueStep(0)).toThrow();
	});

	it("niepoprawne sloty sa odrzucane", () => {
		expect(() => calendarOf([5, 2])).toThrow();
		expect(() => calendarOf([2, 2])).toThrow();
		expect(() => calendarOf([0])).toThrow();
		expect(() => calendarOf([46])).toThrow();
		expect(() => calendarOf([2.5])).toThrow();
	});
});

describe("isWinterWindowWrite", () => {
	const p = CALENDAR.positionOfLeagueStep(WINTER_WINDOW_AFTER_LEAGUE_STEP);

	it("fires once for the write whose range covers the position of league step 23", () => {
		expect(isWinterWindowWrite(p, p + 1)).toBe(true);
		// a write starting before it (a club pausing in that step) still covers it
		expect(isWinterWindowWrite(p - 1, p + 1)).toBe(true);
		expect(isWinterWindowWrite(p - 1, p)).toBe(false);
		expect(isWinterWindowWrite(p + 1, p + 2)).toBe(false);
	});
});
