import { describe, expect, it } from "vitest";
import { FA_CUP_ROUNDS } from "./fa-cup";
import { LEAGUE_CUP_ROUNDS } from "./league-cup";
import {
	CALENDAR,
	CUP_DRAW_LEAD,
	CUP_SLOTS,
	type CupId,
	calendarOf,
	FA_CUP_AFTER_LEAGUE_STEPS,
	FA_CUP_ID,
	isWinterWindowWrite,
	LEAGUE_CUP_AFTER_LEAGUE_STEPS,
	LEAGUE_CUP_ID,
	nextOwnStep,
	revealPosition,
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

	it("34 kolejki: wlasne pauzy, bez krokow terminow pucharow; kazda kolejka raz", () => {
		const played = ALL_STEPS.map((s) => roundsAtStep(s, 34));
		expect(ALL_STEPS.filter((s) => played[s - 1]?.length === 0)).toEqual([
			1, 4, 8, 12, 17, 21, 24, 27, 32, 35, 40, 44,
		]);
		expect(played.flat()).toEqual(Array.from({ length: 34 }, (_, i) => i + 1));
		for (const s of ALL_STEPS) {
			for (const r of roundsAtStep(s, 34)) expect(stepOfRound(r, 34)).toBe(s);
			expect(stepOfRound(roundAtStep(s, 34), 34)).toBe(nextOwnStep(s, 34));
		}
	});

	it("inne liczby kolejek: kolejka r w kroku ceil(46 r / R), jak przed liga 34", () => {
		for (const total of [38, 42, 46]) {
			const steps = Array.from({ length: total }, (_, i) =>
				Math.ceil(((i + 1) * 46) / total),
			);
			expect(steps.map((_, i) => stepOfRound(i + 1, total))).toEqual(steps);
			for (const s of ALL_STEPS) {
				const r = steps.indexOf(s) + 1;
				expect(roundsAtStep(s, total)).toEqual(r === 0 ? [] : [r]);
			}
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
	const CUP = calendarOf({ [LEAGUE_CUP_ID]: LEAGUE_CUP_AFTER_LEAGUE_STEPS });
	const EMPTY = calendarOf({});
	const LC = LEAGUE_CUP_ID;
	/** Round of the League Cup at `p` (the only cup of CUP), null elsewhere. */
	const lcRound = (cal: typeof CUP, p: number) => {
		const at = cal.cupAt(p);
		return at === null ? null : at.cup === LC ? at.round : -1;
	};
	const POSITIONS = Array.from({ length: 60 }, (_, i) => i);

	it("sloty pucharu: rundy na pozycjach 3, 7, 12, 19, 27, 36, 43; baraze 54-56; koniec 57", () => {
		expect(LEAGUE_CUP_ROUNDS).toBe(7);
		expect(LEAGUE_CUP_AFTER_LEAGUE_STEPS).toHaveLength(LEAGUE_CUP_ROUNDS);
		expect(CUP.cups).toEqual([LC]);
		expect(CUP.cupRounds(LC)).toBe(7);
		expect(CUP.cupRounds(FA_CUP_ID)).toBe(0);
		const cups = [3, 7, 12, 19, 27, 36, 43];
		expect(cups.map((p) => lcRound(CUP, p))).toEqual([1, 2, 3, 4, 5, 6, 7]);
		expect(
			[1, 2, 3, 4, 5, 6, 7].map((k) => CUP.positionOfCupRound(LC, k)),
		).toEqual(cups);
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
				CUP.cupAt(p) !== null,
				CUP.playoffRoundOf(p) !== null,
				p === CUP.SEASON_END_POSITION,
			].filter(Boolean);
			expect(kinds.length, `position ${p}`).toBe(p >= 1 && p <= 57 ? 1 : 0);
			expect(CUP.isLeaguePosition(p)).toBe(CUP.leagueStepOf(p) !== null);
			expect(CUP.isCupPosition(p)).toBe(cups.includes(p));
			if (!cups.includes(p)) expect(CUP.cupAt(p)).toBeNull();
		}
		expect(() => CUP.positionOfCupRound(LC, 0)).toThrow();
		expect(() => CUP.positionOfCupRound(LC, 8)).toThrow();
		expect(() => CUP.positionOfCupRound(FA_CUP_ID, 1)).toThrow();
	});

	it("pozycja <-> krok ligi w obie strony; pozycje 1-2 bez zmian", () => {
		expect(CUP.positionOfLeagueStep(1)).toBe(1);
		expect(CUP.positionOfLeagueStep(2)).toBe(2);
		expect(CUP.positionOfLeagueStep(3)).toBe(4);
		for (const s of ALL_STEPS) {
			const p = CUP.positionOfLeagueStep(s);
			expect(CUP.leagueStepOf(p)).toBe(s);
			expect(CUP.cupAt(p)).toBeNull();
		}
		const leaguePositions = POSITIONS.filter((p) => CUP.isLeaguePosition(p));
		expect(leaguePositions).toHaveLength(WORLD_STEPS);
		for (const p of leaguePositions) {
			expect(CUP.positionOfLeagueStep(CUP.leagueStepOf(p) ?? 0)).toBe(p);
		}
		expect(() => CUP.positionOfLeagueStep(0)).toThrow();
		expect(() => CUP.positionOfLeagueStep(47)).toThrow();
	});

	it("liga 34, 38, 42 i 46 kolejek gra W kroku kazdego slotu pucharu", () => {
		for (const rounds of [34, 38, 42, 46]) {
			for (const s of LEAGUE_CUP_AFTER_LEAGUE_STEPS) {
				expect(
					roundsAtStep(s, rounds),
					`${rounds} rounds, step ${s}`,
				).toHaveLength(1);
			}
		}
	});

	it("liga 34, 38, 42 i 46 kolejek: nextOwnPosition z kazdej pozycji ligi nie rzuca i nie przekracza pucharu", () => {
		const leaguePositions = POSITIONS.filter((p) => CUP.isLeaguePosition(p));
		expect(leaguePositions).toHaveLength(WORLD_STEPS);
		for (const rounds of [34, 38, 42, 46]) {
			for (const p of leaguePositions) {
				const s = CUP.leagueStepOf(p) ?? 0;
				const next = CUP.nextOwnPosition(p, rounds);
				expect(next).toBe(CUP.positionOfLeagueStep(nextOwnStep(s, rounds)));
				for (let q = p; q <= next; q++) expect(CUP.cupAt(q)).toBeNull();
			}
		}
	});

	it("nextOwnPosition rzuca tylko, gdy slot jest krokiem pauzy ligi (kalendarz syntetyczny)", () => {
		// PL pauses in step 29: a slot there would leave position 29 + 5 before the cup round.
		expect(roundsAtStep(29, 38)).toEqual([]);
		const paused = calendarOf({ [LC]: [2, 5, 9, 15, 22, 29, 36] });
		const p = paused.positionOfLeagueStep(29);
		expect(paused.cupAt(p + 1)).toEqual({ cup: LC, round: 6 });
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
			expect(EMPTY.cupAt(p)).toBeNull();
			expect(EMPTY.leagueStepOf(p)).toBe(p >= 1 && p <= WORLD_STEPS ? p : null);
		}
		for (const s of ALL_STEPS) {
			expect(EMPTY.positionOfLeagueStep(s)).toBe(s);
			for (const rounds of [4, 38, 46]) {
				expect(EMPTY.nextOwnPosition(s, rounds)).toBe(nextOwnStep(s, rounds));
			}
		}
		expect(EMPTY.cups).toEqual([]);
		expect(() => EMPTY.positionOfCupRound(LC, 1)).toThrow();
		expect(EMPTY.playoffRoundOf(47.5)).toBeNull();
		expect([1, 2, 3].map((r) => EMPTY.positionOfPlayoffRound(r))).toEqual([
			47, 48, 49,
		]);
	});

	it("aktywny kalendarz (fa-cup p3) ma sloty obu pucharow", () => {
		const full = calendarOf(CUP_SLOTS);
		expect(CALENDAR.cups).toEqual([FA_CUP_ID, LC]);
		expect(CALENDAR.cupSlots(LC)).toEqual(LEAGUE_CUP_AFTER_LEAGUE_STEPS);
		expect(CALENDAR.cupSlots(FA_CUP_ID)).toEqual(FA_CUP_AFTER_LEAGUE_STEPS);
		expect(CALENDAR.PLAYOFF_POSITIONS).toEqual({
			semi1: 63,
			semi2: 64,
			final: 65,
		});
		expect(CALENDAR.SEASON_END_POSITION).toBe(66);
		for (let p = 0; p <= 70; p++) {
			expect(CALENDAR.cupAt(p)).toEqual(full.cupAt(p));
			expect(CALENDAR.leagueStepOf(p)).toBe(full.leagueStepOf(p));
			expect(CALENDAR.playoffRoundOf(p)).toBe(full.playoffRoundOf(p));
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
			const p = CUP.positionOfCupRound(LC, k);
			expect(CUP.upcomingLeagueStep(p)).toBe(CUP.leagueStepOf(p + 1));
		}
		expect(() => CUP.upcomingLeagueStep(0)).toThrow();
	});

	it("niepoprawne sloty sa odrzucane", () => {
		for (const bad of [[5, 2], [2, 2], [0], [46], [2.5]]) {
			expect(() => calendarOf({ [LC]: bad })).toThrow();
			expect(() => calendarOf({ [FA_CUP_ID]: bad })).toThrow();
		}
		// Two cups after the same league step.
		expect(() => calendarOf({ [LC]: [2, 5], [FA_CUP_ID]: [5] })).toThrow(
			/two cups/,
		);
		expect(() => calendarOf({ 39: [2] } as never)).toThrow(/unknown cup/);
	});
});

describe("kalendarz dwoch pucharow (fa-cup p1)", () => {
	const FULL = calendarOf(CUP_SLOTS);
	const LC = LEAGUE_CUP_ID;
	const FA = FA_CUP_ID;
	const POSITIONS = Array.from({ length: 70 }, (_, i) => i);
	const CUP_IDS: CupId[] = [LC, FA];

	it("sloty: Puchar Ligi bez zmian, FA Cup 9 rund, wszystkie kroki rozne", () => {
		expect(CUP_SLOTS[LC]).toEqual([2, 5, 9, 15, 22, 30, 36]);
		expect(CUP_SLOTS[FA]).toBe(FA_CUP_AFTER_LEAGUE_STEPS);
		expect(FA_CUP_AFTER_LEAGUE_STEPS).toEqual([
			11, 16, 20, 26, 31, 34, 39, 43, 45,
		]);
		expect(FA_CUP_AFTER_LEAGUE_STEPS).toHaveLength(FA_CUP_ROUNDS);
		const all = [...CUP_SLOTS[LC], ...CUP_SLOTS[FA]];
		expect(new Set(all).size).toBe(all.length);
		expect(FULL.cups).toEqual([FA, LC]);
		expect(FULL.cupRounds(LC)).toBe(LEAGUE_CUP_ROUNDS);
		expect(FULL.cupRounds(FA)).toBe(FA_CUP_ROUNDS);
		expect(FULL.cupSlots(FA)).toEqual(FA_CUP_AFTER_LEAGUE_STEPS);
	});

	it("66 pozycji: 46 krokow ligi + 7 + 9 rund pucharow, baraze 63-65, koniec 66", () => {
		expect(FULL.positionOfLeagueStep(WORLD_STEPS)).toBe(62);
		expect(FULL.PLAYOFF_POSITIONS).toEqual({ semi1: 63, semi2: 64, final: 65 });
		expect(FULL.SEASON_END_POSITION).toBe(66);
		expect([1, 2, 3].map((r) => FULL.positionOfPlayoffRound(r))).toEqual([
			63, 64, 65,
		]);
		const lc = [1, 2, 3, 4, 5, 6, 7].map((k) => FULL.positionOfCupRound(LC, k));
		const fa = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) =>
			FULL.positionOfCupRound(FA, k),
		);
		expect(lc).toEqual([3, 7, 12, 20, 30, 40, 49]);
		expect(fa).toEqual([15, 22, 27, 35, 42, 46, 53, 58, 61]);
		let league = 0;
		let cup = 0;
		for (const p of POSITIONS) {
			const kinds = [
				FULL.leagueStepOf(p) !== null,
				FULL.cupAt(p) !== null,
				FULL.playoffRoundOf(p) !== null,
				p === FULL.SEASON_END_POSITION,
			].filter(Boolean);
			expect(kinds.length, `position ${p}`).toBe(p >= 1 && p <= 66 ? 1 : 0);
			expect(FULL.isCupPosition(p)).toBe(FULL.cupAt(p) !== null);
			if (FULL.isLeaguePosition(p)) league++;
			if (FULL.isCupPosition(p)) cup++;
		}
		expect(league).toBe(WORLD_STEPS);
		expect(cup).toBe(LEAGUE_CUP_ROUNDS + FA_CUP_ROUNDS);
		expect(() => FULL.positionOfCupRound(FA, 0)).toThrow();
		expect(() => FULL.positionOfCupRound(FA, 10)).toThrow();
		expect(() => FULL.positionOfCupRound(LC, 8)).toThrow();
	});

	it("kazda pozycja w obie strony: krok ligi, (puchar, runda), runda barazy", () => {
		for (const p of POSITIONS) {
			const step = FULL.leagueStepOf(p);
			if (step !== null) expect(FULL.positionOfLeagueStep(step)).toBe(p);
			const at = FULL.cupAt(p);
			if (at !== null) {
				expect(FULL.positionOfCupRound(at.cup, at.round)).toBe(p);
			}
			const po = FULL.playoffRoundOf(p);
			if (po !== null) expect(FULL.positionOfPlayoffRound(po)).toBe(p);
		}
		for (const cup of CUP_IDS) {
			for (let k = 1; k <= FULL.cupRounds(cup); k++) {
				const p = FULL.positionOfCupRound(cup, k);
				expect(FULL.cupAt(p)).toEqual({ cup, round: k });
				// The cup round comes straight after its league step.
				expect(FULL.leagueStepOf(p - 1)).toBe(FULL.cupSlots(cup)[k - 1]);
				expect(FULL.upcomingLeagueStep(p)).toBe(
					(FULL.cupSlots(cup)[k - 1] ?? 0) + 1,
				);
			}
		}
	});

	it("liga 34, 38, 42 i 46 kolejek gra w kroku kazdego slotu obu pucharow", () => {
		for (const rounds of [34, 38, 42, 46]) {
			for (const cup of CUP_IDS) {
				for (const s of CUP_SLOTS[cup]) {
					expect(
						roundsAtStep(s, rounds),
						`${rounds} rounds, cup ${cup}, step ${s}`,
					).toHaveLength(1);
				}
			}
		}
	});

	it("liga 34, 38, 42 i 46 kolejek: nextOwnPosition nie przekracza pozycji pucharu", () => {
		const leaguePositions = POSITIONS.filter((p) => FULL.isLeaguePosition(p));
		expect(leaguePositions).toHaveLength(WORLD_STEPS);
		for (const rounds of [34, 38, 42, 46]) {
			for (const p of leaguePositions) {
				const s = FULL.leagueStepOf(p) ?? 0;
				const next = FULL.nextOwnPosition(p, rounds);
				expect(next).toBe(FULL.positionOfLeagueStep(nextOwnStep(s, rounds)));
				for (let q = p; q <= next; q++)
					expect(FULL.isCupPosition(q)).toBe(false);
			}
		}
	});

	it("okno zimowe nadal po kroku ligi 23", () => {
		const p = FULL.positionOfLeagueStep(WINTER_WINDOW_AFTER_LEAGUE_STEP);
		expect(FULL.leagueStepOf(p)).toBe(23);
		expect(isWinterWindowWrite(p, p + 1, FULL)).toBe(true);
		expect(isWinterWindowWrite(p - 1, p, FULL)).toBe(false);
		expect(isWinterWindowWrite(p + 1, p + 2, FULL)).toBe(false);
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

describe("cupDrawPosition (cup-draw-earlier)", () => {
	it("draws every round of both cups one league position before its cup position", () => {
		for (const cup of CALENDAR.cups) {
			for (let round = 1; round <= CALENDAR.cupRounds(cup); round++) {
				const d = CALENDAR.cupDrawPosition(cup, round);
				expect(d).toBe(CALENDAR.positionOfCupRound(cup, round) - CUP_DRAW_LEAD);
				expect(d).toBeGreaterThanOrEqual(1);
				expect(CALENDAR.isLeaguePosition(d)).toBe(true);
				if (round > 1) {
					expect(d).toBeGreaterThan(
						CALENDAR.positionOfCupRound(cup, round - 1),
					);
				}
			}
		}
	});

	it("draws League Cup round 1 at 2 and FA Cup round 1 at 14", () => {
		expect(CALENDAR.cupDrawPosition(LEAGUE_CUP_ID, 1)).toBe(2);
		expect(CALENDAR.cupDrawPosition(FA_CUP_ID, 1)).toBe(14);
		expect(() => CALENDAR.cupDrawPosition(LEAGUE_CUP_ID, 8)).toThrow();
	});
});

describe("revealPosition (cup-draw-earlier)", () => {
	it("is the next own league match of a 38-round league", () => {
		expect(revealPosition(1, 38)).toBe(2);
		expect(revealPosition(38, 38)).toBe(39);
		expect(revealPosition(47, 38)).toBe(48);
	});

	it("is the step itself at every league position of a 46-round league", () => {
		for (let p = 1; p < CALENDAR.SEASON_END_POSITION; p++) {
			if (CALENDAR.isLeaguePosition(p)) expect(revealPosition(p, 46)).toBe(p);
		}
	});

	it("is the step without a league and at cup, play-off and end positions", () => {
		expect(revealPosition(1, null)).toBe(1);
		expect(revealPosition(38, null)).toBe(38);
		expect(revealPosition(3, 38)).toBe(3);
		expect(revealPosition(CALENDAR.PLAYOFF_POSITIONS.semi1, 38)).toBe(
			CALENDAR.PLAYOFF_POSITIONS.semi1,
		);
		expect(revealPosition(CALENDAR.SEASON_END_POSITION, 46)).toBe(
			CALENDAR.SEASON_END_POSITION,
		);
	});
});
