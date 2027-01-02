import { describe, expect, it } from "vitest";
import { FA_CUP_ROUNDS } from "./fa-cup";
import { LEAGUE_CUP_ROUNDS } from "./league-cup";
import { hashString } from "./rng";
import {
	CALENDAR,
	COMMUNITY_SHIELD_ID,
	COPA_DEL_REY_AFTER_LEAGUE_STEPS,
	COPA_DEL_REY_ID,
	CUP_DRAW_LEAD,
	CUP_SLOTS,
	type CupId,
	calendarOf,
	FA_CUP_AFTER_LEAGUE_STEPS,
	FA_CUP_ID,
	isLeagueOver,
	isSummerPosition,
	isSuperCup,
	isWinterWindowWrite,
	LEAGUE_CUP_AFTER_LEAGUE_STEPS,
	LEAGUE_CUP_ID,
	lastLeagueStepOf,
	nextOwnStep,
	playoffRoundsOf,
	playoffStageOf,
	revealPosition,
	roundAtStep,
	roundsAtStep,
	SEASON_START_POSITION,
	SUPERCOPA_AFTER_LEAGUE_STEPS,
	SUPERCOPA_ID,
	stepOfRound,
	WINTER_WINDOW_AFTER_LEAGUE_STEP,
	WORLD_STEPS,
} from "./world-calendar";

/** A country without its own entry in the calendar: the season of 46 steps and 3 play-off rounds. */
const ENG = "England";
const ALL_STEPS = Array.from({ length: WORLD_STEPS }, (_, i) => i + 1);

describe("world-calendar", () => {
	it("46 kolejek: krok = kolejka", () => {
		expect(WORLD_STEPS).toBe(46);
		for (const s of ALL_STEPS) {
			expect(stepOfRound(s, 46, ENG)).toBe(s);
			expect(roundsAtStep(s, 46, ENG)).toEqual([s]);
		}
	});

	it("PL 38 kolejek: 8 krokow pauzy, kazda kolejka raz, ostatnia w kroku 46", () => {
		const played = ALL_STEPS.map((s) => roundsAtStep(s, 38, ENG));
		expect(played.filter((r) => r.length === 0)).toHaveLength(8);
		expect(played.every((r) => r.length <= 1)).toBe(true);
		expect(played.flat()).toEqual(Array.from({ length: 38 }, (_, i) => i + 1));
		expect(stepOfRound(38, 38, ENG)).toBe(46);
		expect(roundsAtStep(46, 38, ENG)).toEqual([38]);
		// Round 1 is in step 2: PL pauses in step 1.
		expect(roundsAtStep(1, 38, ENG)).toEqual([]);
		expect(stepOfRound(1, 38, ENG)).toBe(2);
		for (const s of ALL_STEPS) {
			for (const r of roundsAtStep(s, 38, ENG))
				expect(stepOfRound(r, 38, ENG)).toBe(s);
		}
	});

	it("34 kolejki: wlasne pauzy, bez krokow terminow pucharow; kazda kolejka raz", () => {
		const played = ALL_STEPS.map((s) => roundsAtStep(s, 34, ENG));
		expect(ALL_STEPS.filter((s) => played[s - 1]?.length === 0)).toEqual([
			1, 4, 8, 12, 17, 21, 24, 27, 32, 35, 40, 44,
		]);
		expect(played.flat()).toEqual(Array.from({ length: 34 }, (_, i) => i + 1));
		for (const s of ALL_STEPS) {
			for (const r of roundsAtStep(s, 34, ENG))
				expect(stepOfRound(r, 34, ENG)).toBe(s);
			expect(stepOfRound(roundAtStep(s, 34, ENG), 34, ENG)).toBe(
				nextOwnStep(s, 34, ENG),
			);
		}
	});

	it("inne liczby kolejek: kolejka r w kroku ceil(46 r / R), jak przed liga 34", () => {
		for (const total of [38, 42, 46]) {
			const steps = Array.from({ length: total }, (_, i) =>
				Math.ceil(((i + 1) * 46) / total),
			);
			expect(steps.map((_, i) => stepOfRound(i + 1, total, ENG))).toEqual(
				steps,
			);
			for (const s of ALL_STEPS) {
				const r = steps.indexOf(s) + 1;
				expect(roundsAtStep(s, total, ENG)).toEqual(r === 0 ? [] : [r]);
			}
		}
	});

	it("ostatnia kolejka kazdej ligi wypada w kroku 46", () => {
		for (let r = 1; r <= 46; r++) {
			expect(stepOfRound(r, r, ENG)).toBe(46);
			expect(roundsAtStep(46, r, ENG)).toEqual([r]);
		}
	});

	it("nextOwnStep: najblizszy krok >= step z meczem ligi", () => {
		expect(nextOwnStep(1, 46, ENG)).toBe(1);
		expect(nextOwnStep(1, 38, ENG)).toBe(2);
		expect(nextOwnStep(46, 38, ENG)).toBe(46);
		for (const s of ALL_STEPS) {
			const t = nextOwnStep(s, 38, ENG);
			expect(t).toBeGreaterThanOrEqual(s);
			expect(roundsAtStep(t, 38, ENG)).toHaveLength(1);
			for (let k = s; k < t; k++) expect(roundsAtStep(k, 38, ENG)).toEqual([]);
		}
		expect(() => nextOwnStep(0, 38, ENG)).toThrow();
		expect(() => nextOwnStep(47, 38, ENG)).toThrow();
	});

	it("roundAtStep: biezaca kolejka ligi w kroku", () => {
		expect(roundAtStep(1, 38, ENG)).toBe(1);
		expect(roundAtStep(2, 38, ENG)).toBe(1);
		expect(roundAtStep(3, 38, ENG)).toBe(2);
		expect(roundAtStep(46, 38, ENG)).toBe(38);
		expect(roundAtStep(10, 46, ENG)).toBe(10);
		for (const s of ALL_STEPS) {
			const r = roundAtStep(s, 38, ENG);
			expect(stepOfRound(r, 38, ENG)).toBe(nextOwnStep(s, 38, ENG));
		}
	});
});

describe("pozycje sezonu z pucharem (league-cup p1)", () => {
	const CUP = calendarOf({ [LEAGUE_CUP_ID]: LEAGUE_CUP_AFTER_LEAGUE_STEPS });
	const EMPTY = calendarOf({});
	const LC = LEAGUE_CUP_ID;
	/** Round of the League Cup at `p` (the only cup of CUP), null elsewhere. */
	const lcRound = (cal: typeof CUP, p: number) => {
		const at = cal.cupAt(p, ENG);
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
		expect([53, 54, 55, 56, 57].map((p) => CUP.playoffRoundOf(p, ENG))).toEqual(
			[null, 1, 2, 3, null],
		);
		expect(CUP.positionOfLeagueStep(46)).toBe(53);
		expect([1, 2, 3].map((r) => CUP.positionOfPlayoffRound(r, ENG))).toEqual([
			54, 55, 56,
		]);
		expect(() => CUP.positionOfPlayoffRound(0, ENG)).toThrow();
		expect(() => CUP.positionOfPlayoffRound(4, ENG)).toThrow();
		for (const p of POSITIONS) {
			const kinds = [
				CUP.leagueStepOf(p) !== null,
				CUP.cupAt(p, ENG) !== null,
				CUP.playoffRoundOf(p, ENG) !== null,
				p === CUP.SEASON_END_POSITION,
			].filter(Boolean);
			expect(kinds.length, `position ${p}`).toBe(p >= 1 && p <= 57 ? 1 : 0);
			expect(CUP.isLeaguePosition(p, ENG)).toBe(CUP.leagueStepOf(p) !== null);
			expect(CUP.isCupPosition(p)).toBe(cups.includes(p));
			if (!cups.includes(p)) expect(CUP.cupAt(p, ENG)).toBeNull();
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
			expect(CUP.cupAt(p, ENG)).toBeNull();
		}
		const leaguePositions = POSITIONS.filter((p) =>
			CUP.isLeaguePosition(p, ENG),
		);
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
					roundsAtStep(s, rounds, ENG),
					`${rounds} rounds, step ${s}`,
				).toHaveLength(1);
			}
		}
	});

	it("liga 34, 38, 42 i 46 kolejek: nextOwnPosition z kazdej pozycji ligi nie rzuca i nie przekracza pucharu", () => {
		const leaguePositions = POSITIONS.filter((p) =>
			CUP.isLeaguePosition(p, ENG),
		);
		expect(leaguePositions).toHaveLength(WORLD_STEPS);
		for (const rounds of [34, 38, 42, 46]) {
			for (const p of leaguePositions) {
				const s = CUP.leagueStepOf(p) ?? 0;
				const next = CUP.nextOwnPosition(p, rounds, ENG);
				expect(next).toBe(
					CUP.positionOfLeagueStep(nextOwnStep(s, rounds, ENG)),
				);
				for (let q = p; q <= next; q++) expect(CUP.cupAt(q, ENG)).toBeNull();
			}
		}
	});

	it("nextOwnPosition rzuca tylko, gdy slot jest krokiem pauzy ligi (kalendarz syntetyczny)", () => {
		// PL pauses in step 29: a slot there would leave position 29 + 5 before the cup round.
		expect(roundsAtStep(29, 38, ENG)).toEqual([]);
		const paused = calendarOf({ [LC]: [2, 5, 9, 15, 22, 29, 36] });
		const p = paused.positionOfLeagueStep(29);
		expect(paused.cupAt(p + 1, ENG)).toEqual({ cup: LC, round: 6 });
		expect(() => paused.nextOwnPosition(p, 38, ENG)).toThrow(/next cup round/);
		expect(paused.nextOwnPosition(p, 46, ENG)).toBe(p);
	});

	it("nextOwnPosition: tylko z pozycji ligi, nie przekracza rundy pucharu", () => {
		expect(CUP.nextOwnPosition(1, 38, ENG)).toBe(2);
		expect(CUP.nextOwnPosition(4, 46, ENG)).toBe(4);
		expect(() => CUP.nextOwnPosition(3, 38, ENG)).toThrow();
		expect(() => CUP.nextOwnPosition(54, 38, ENG)).toThrow();
		// A league of 4 rounds plays in steps 12, 23, 35, 46: from step 3 it would cross cup round 2.
		expect(() =>
			CUP.nextOwnPosition(CUP.positionOfLeagueStep(3), 4, ENG),
		).toThrow();
	});

	it("wariant [] to dzisiejsze numery krokow", () => {
		expect(EMPTY.PLAYOFF_POSITIONS).toEqual({
			semi1: 47,
			semi2: 48,
			final: 49,
		});
		expect(EMPTY.SEASON_END_POSITION).toBe(50);
		for (const p of POSITIONS) {
			expect(EMPTY.playoffRoundOf(p, ENG)).toBe(
				p >= 47 && p <= 49 ? p - 46 : null,
			);
			expect(EMPTY.cupAt(p, ENG)).toBeNull();
			expect(EMPTY.leagueStepOf(p)).toBe(p >= 1 && p <= WORLD_STEPS ? p : null);
		}
		for (const s of ALL_STEPS) {
			expect(EMPTY.positionOfLeagueStep(s)).toBe(s);
			for (const rounds of [4, 38, 46]) {
				expect(EMPTY.nextOwnPosition(s, rounds, ENG)).toBe(
					nextOwnStep(s, rounds, ENG),
				);
			}
		}
		expect(EMPTY.cups).toEqual([]);
		expect(() => EMPTY.positionOfCupRound(LC, 1)).toThrow();
		expect(EMPTY.playoffRoundOf(47.5, ENG)).toBeNull();
		expect([1, 2, 3].map((r) => EMPTY.positionOfPlayoffRound(r, ENG))).toEqual([
			47, 48, 49,
		]);
	});

	it("aktywny kalendarz (fa-cup p3) ma sloty obu pucharow", () => {
		const full = calendarOf(CUP_SLOTS);
		expect(CALENDAR.cups).toEqual([
			FA_CUP_ID,
			LC,
			COPA_DEL_REY_ID,
			COMMUNITY_SHIELD_ID,
			SUPERCOPA_ID,
		]);
		expect(CALENDAR.cupSlots(LC)).toEqual(LEAGUE_CUP_AFTER_LEAGUE_STEPS);
		expect(CALENDAR.cupSlots(FA_CUP_ID)).toEqual(FA_CUP_AFTER_LEAGUE_STEPS);
		expect(CALENDAR.PLAYOFF_POSITIONS).toEqual({
			semi1: 63,
			semi2: 64,
			final: 65,
		});
		expect(CALENDAR.SEASON_END_POSITION).toBe(66);
		for (let p = 0; p <= 70; p++) {
			expect(CALENDAR.cupAt(p, ENG)).toEqual(full.cupAt(p, ENG));
			expect(CALENDAR.leagueStepOf(p)).toBe(full.leagueStepOf(p));
			expect(CALENDAR.playoffRoundOf(p, ENG)).toBe(full.playoffRoundOf(p, ENG));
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
		expect(CUP.upcomingLeagueStep(0)).toBe(1);
		expect(() => CUP.upcomingLeagueStep(-1)).toThrow();
	});

	it("niepoprawne sloty sa odrzucane", () => {
		for (const bad of [[5, 2], [2, 2], [0, 0], [-1], [46], [2.5]]) {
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
		expect(FULL.cups).toEqual([
			FA,
			LC,
			COPA_DEL_REY_ID,
			COMMUNITY_SHIELD_ID,
			SUPERCOPA_ID,
		]);
		expect(FULL.cupRounds(LC)).toBe(LEAGUE_CUP_ROUNDS);
		expect(FULL.cupRounds(FA)).toBe(FA_CUP_ROUNDS);
		expect(FULL.cupSlots(FA)).toEqual(FA_CUP_AFTER_LEAGUE_STEPS);
	});

	it("66 pozycji: 46 krokow ligi + 7 + 9 rund pucharow, baraze 63-65, koniec 66", () => {
		expect(FULL.positionOfLeagueStep(WORLD_STEPS)).toBe(62);
		expect(FULL.PLAYOFF_POSITIONS).toEqual({ semi1: 63, semi2: 64, final: 65 });
		expect(FULL.SEASON_END_POSITION).toBe(66);
		expect([1, 2, 3].map((r) => FULL.positionOfPlayoffRound(r, ENG))).toEqual([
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
				FULL.cupAt(p, ENG) !== null,
				FULL.playoffRoundOf(p, ENG) !== null,
				p === FULL.SEASON_END_POSITION,
			].filter(Boolean);
			// Position 0 is the Community Shield.
			expect(kinds.length, `position ${p}`).toBe(p <= 66 ? 1 : 0);
			expect(FULL.isCupPosition(p)).toBe(FULL.cupAt(p, ENG) !== null);
			if (FULL.isLeaguePosition(p, ENG)) league++;
			if (FULL.isCupPosition(p)) cup++;
		}
		expect(league).toBe(WORLD_STEPS);
		expect(cup).toBe(LEAGUE_CUP_ROUNDS + FA_CUP_ROUNDS + 1);
		expect(() => FULL.positionOfCupRound(FA, 0)).toThrow();
		expect(() => FULL.positionOfCupRound(FA, 10)).toThrow();
		expect(() => FULL.positionOfCupRound(LC, 8)).toThrow();
	});

	it("kazda pozycja w obie strony: krok ligi, (puchar, runda), runda barazy", () => {
		for (const p of POSITIONS) {
			const step = FULL.leagueStepOf(p);
			if (step !== null) expect(FULL.positionOfLeagueStep(step)).toBe(p);
			const at = FULL.cupAt(p, ENG);
			if (at !== null) {
				expect(FULL.positionOfCupRound(at.cup, at.round)).toBe(p);
			}
			const po = FULL.playoffRoundOf(p, ENG);
			if (po !== null) expect(FULL.positionOfPlayoffRound(po, ENG)).toBe(p);
		}
		for (const cup of CUP_IDS) {
			for (let k = 1; k <= FULL.cupRounds(cup); k++) {
				const p = FULL.positionOfCupRound(cup, k);
				expect(FULL.cupAt(p, ENG)).toEqual({ cup, round: k });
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
						roundsAtStep(s, rounds, ENG),
						`${rounds} rounds, cup ${cup}, step ${s}`,
					).toHaveLength(1);
				}
			}
		}
	});

	it("liga 34, 38, 42 i 46 kolejek: nextOwnPosition nie przekracza pozycji pucharu", () => {
		const leaguePositions = POSITIONS.filter((p) =>
			FULL.isLeaguePosition(p, ENG),
		);
		expect(leaguePositions).toHaveLength(WORLD_STEPS);
		for (const rounds of [34, 38, 42, 46]) {
			for (const p of leaguePositions) {
				const s = FULL.leagueStepOf(p) ?? 0;
				const next = FULL.nextOwnPosition(p, rounds, ENG);
				expect(next).toBe(
					FULL.positionOfLeagueStep(nextOwnStep(s, rounds, ENG)),
				);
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
		// The super cups are not drawn.
		for (const cup of CALENDAR.cups.filter((c) => !isSuperCup(c))) {
			for (let round = 1; round <= CALENDAR.cupRounds(cup); round++) {
				const d = CALENDAR.cupDrawPosition(cup, round);
				expect(d).toBe(CALENDAR.positionOfCupRound(cup, round) - CUP_DRAW_LEAD);
				expect(d).toBeGreaterThanOrEqual(1);
				expect(CALENDAR.isLeaguePosition(d, ENG)).toBe(true);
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
		expect(revealPosition(1, 38, ENG)).toBe(2);
		expect(revealPosition(38, 38, ENG)).toBe(39);
		expect(revealPosition(47, 38, ENG)).toBe(48);
	});

	it("is the step itself at every league position of a 46-round league", () => {
		for (let p = 1; p < CALENDAR.SEASON_END_POSITION; p++) {
			if (CALENDAR.isLeaguePosition(p, ENG))
				expect(revealPosition(p, 46, ENG)).toBe(p);
		}
	});

	it("is the step without a league and at cup, play-off and end positions", () => {
		expect(revealPosition(1, null, ENG)).toBe(1);
		expect(revealPosition(38, null, ENG)).toBe(38);
		expect(revealPosition(3, 38, ENG)).toBe(3);
		expect(revealPosition(CALENDAR.PLAYOFF_POSITIONS.semi1, 38, ENG)).toBe(
			CALENDAR.PLAYOFF_POSITIONS.semi1,
		);
		expect(revealPosition(CALENDAR.SEASON_END_POSITION, 46, ENG)).toBe(
			CALENDAR.SEASON_END_POSITION,
		);
	});
});

describe("calendar of a country (spain-promotion-relegation p2)", () => {
	const seq = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
	const orThrows = (f: () => unknown) => {
		try {
			return f();
		} catch {
			return "throws";
		}
	};
	const CUP_STEPS = [
		...LEAGUE_CUP_AFTER_LEAGUE_STEPS,
		...FA_CUP_AFTER_LEAGUE_STEPS,
	];
	const pausesOf = (rounds: number, country: string) =>
		seq(lastLeagueStepOf(country)).filter(
			(s) => roundsAtStep(s, rounds, country).length === 0,
		);

	/** Every answer of the calendar for a country, as the code before the country argument gave it. */
	const tablesOf = (c: string) => ({
		stepOfRound: seq(46).map((t) => seq(t).map((r) => stepOfRound(r, t, c))),
		roundsAtStep: seq(46).map((t) => seq(46).map((s) => roundsAtStep(s, t, c))),
		roundAtStep: seq(46).map((t) => seq(47).map((s) => roundAtStep(s, t, c))),
		nextOwnStep: seq(46).map((t) =>
			seq(47).map((s) => orThrows(() => nextOwnStep(s, t, c))),
		),
		nextOwnPosition: seq(46).map((t) =>
			seq(67).map((p) => orThrows(() => CALENDAR.nextOwnPosition(p, t, c))),
		),
		revealPosition: [34, 38, 42, 46, null].map((t) =>
			seq(67).map((p) => revealPosition(p, t, c)),
		),
		playoffRoundOf: seq(70).map((p) => CALENDAR.playoffRoundOf(p, c)),
		isLeaguePosition: seq(70).map((p) => CALENDAR.isLeaguePosition(p, c)),
		leagueStepOf: seq(70).map((p) => CALENDAR.leagueStepOf(p)),
		positionOfPlayoffRound: seq(4).map((r) =>
			orThrows(() => CALENDAR.positionOfPlayoffRound(r, c)),
		),
		upcomingLeagueStep: seq(70).map((p) => CALENDAR.upcomingLeagueStep(p)),
	});

	// "Testland" has no entry of its own (career:smoke --split-country).
	it.each(["England", "Testland"])(
		"%s: every answer equals the one frozen from the one-country calendar",
		(country) => {
			// Hashes of the whole tables (1..46 rounds, every step and position), taken from the old code.
			expect(
				Object.fromEntries(
					Object.entries(tablesOf(country)).map(([name, table]) => [
						name,
						hashString(JSON.stringify(table)),
					]),
				),
			).toEqual({
				stepOfRound: 3792769997,
				roundsAtStep: 3413368247,
				roundAtStep: 45448479,
				nextOwnStep: 770342058,
				nextOwnPosition: 1104352851,
				revealPosition: 1193850546,
				playoffRoundOf: 2449875892,
				isLeaguePosition: 1023472181,
				leagueStepOf: 1063016826,
				positionOfPlayoffRound: 3543300364,
				upcomingLeagueStep: 924729414,
			});
			// The same in a readable form for the league sizes of a career.
			expect(pausesOf(34, country)).toEqual([
				1, 4, 8, 12, 17, 21, 24, 27, 32, 35, 40, 44,
			]);
			expect(pausesOf(38, country)).toEqual([1, 6, 12, 18, 24, 29, 35, 41]);
			expect(pausesOf(42, country)).toEqual([1, 12, 24, 35]);
			expect(pausesOf(46, country)).toEqual([]);
			expect(lastLeagueStepOf(country)).toBe(46);
			expect(playoffRoundsOf(country)).toBe(3);
		},
	);

	it("Spain: 45 steps, own pauses, every round once and in order, the last one in step 45", () => {
		expect(lastLeagueStepOf("Spain")).toBe(45);
		expect(pausesOf(34, "Spain")).toEqual([
			3, 6, 10, 14, 18, 23, 27, 32, 35, 38, 42,
		]);
		expect(pausesOf(38, "Spain")).toEqual([3, 10, 17, 23, 29, 35, 42]);
		expect(pausesOf(42, "Spain")).toEqual([8, 24, 38]);
		for (const rounds of [34, 38, 42]) {
			expect(seq(45).flatMap((s) => roundsAtStep(s, rounds, "Spain"))).toEqual(
				seq(rounds),
			);
			expect(stepOfRound(rounds, rounds, "Spain")).toBe(45);
			expect(roundsAtStep(46, rounds, "Spain")).toEqual([]);
			expect(roundAtStep(46, rounds, "Spain")).toBe(rounds + 1);
			for (const r of seq(rounds)) {
				const step = stepOfRound(r, rounds, "Spain");
				expect(roundsAtStep(step, rounds, "Spain")).toEqual([r]);
				expect(roundAtStep(step, rounds, "Spain")).toBe(r);
			}
		}
	});

	it("Spain: a match of every league in each cup step; pauses even, never adjacent, never of all leagues", () => {
		for (const rounds of [34, 38, 42]) {
			for (const s of CUP_STEPS) {
				expect(
					roundsAtStep(s, rounds, "Spain"),
					`${rounds} rounds, step ${s}`,
				).toHaveLength(1);
			}
			const pauses = pausesOf(rounds, "Spain");
			expect(pauses).toHaveLength(45 - rounds);
			const gaps = pauses.slice(1).map((s, i) => s - (pauses[i] ?? 0));
			expect(Math.min(...gaps)).toBeGreaterThanOrEqual(2);
			expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(2);
		}
		for (const s of seq(45)) {
			expect(
				[34, 38, 42].some((r) => roundsAtStep(s, r, "Spain").length > 0),
				`step ${s}`,
			).toBe(true);
		}
	});

	it("Spain: nextOwnPosition never crosses a cup position; nothing of the league from position 61", () => {
		for (let p = 1; p <= 60; p++) {
			if (CALENDAR.isCupPosition(p)) continue;
			expect(CALENDAR.isLeaguePosition(p, "Spain")).toBe(true);
			for (const rounds of [34, 38, 42]) {
				const next = CALENDAR.nextOwnPosition(p, rounds, "Spain");
				for (let q = p; q <= next; q++) {
					expect(CALENDAR.isCupPosition(q)).toBe(false);
				}
				expect(revealPosition(p, rounds, "Spain")).toBe(next);
			}
		}
		for (let p = 61; p <= 67; p++) {
			expect(CALENDAR.isLeaguePosition(p, "Spain")).toBe(false);
			expect(() => CALENDAR.nextOwnPosition(p, 42, "Spain")).toThrow();
			expect(revealPosition(p, 42, "Spain")).toBe(p);
		}
		expect(() => nextOwnStep(46, 42, "Spain")).toThrow();
		expect(() => stepOfRound(1, 46, "Spain")).toThrow();
	});

	it("play-off rounds and positions both ways: 63-65 in England, 62-65 in Spain", () => {
		const positions = { England: [63, 64, 65], Spain: [62, 63, 64, 65] };
		for (const [country, list] of Object.entries(positions)) {
			expect(playoffRoundsOf(country)).toBe(list.length);
			expect(
				seq(list.length).map((r) =>
					CALENDAR.positionOfPlayoffRound(r, country),
				),
			).toEqual(list);
			for (let p = 0; p <= 70; p++) {
				const i = list.indexOf(p);
				expect(CALENDAR.playoffRoundOf(p, country)).toBe(i < 0 ? null : i + 1);
				// A position of the season is one thing in one country.
				const kinds = [
					CALENDAR.isLeaguePosition(p, country),
					CALENDAR.isCupPosition(p),
					i >= 0,
					p === CALENDAR.SEASON_END_POSITION,
				].filter(Boolean);
				// Position 0 is a cup position, the Community Shield.
				expect(kinds.length, `${country} ${p}`).toBe(p <= 66 ? 1 : 0);
			}
			for (const bad of [0, list.length + 1, 1.5]) {
				expect(() => CALENDAR.positionOfPlayoffRound(bad, country)).toThrow();
			}
		}
	});
});

describe("calendar of a background country (european-background-leagues p1)", () => {
	const positions = Array.from({ length: 71 }, (_, p) => p);

	it.each(["Italy", "Germany", "France", "Netherlands", "Portugal"])(
		"%s: the league steps of England, no play-offs and no cups",
		(country) => {
			expect(lastLeagueStepOf(country)).toBe(46);
			expect(playoffRoundsOf(country)).toBe(0);
			for (const rounds of [34, 38]) {
				for (let r = 1; r <= rounds; r++) {
					expect(stepOfRound(r, rounds, country)).toBe(
						stepOfRound(r, rounds, "England"),
					);
				}
			}
			for (const p of positions) {
				expect(CALENDAR.playoffRoundOf(p, country)).toBeNull();
				expect(CALENDAR.cupAt(p, country)).toBeNull();
				expect(CALENDAR.isLeaguePosition(p, country)).toBe(
					CALENDAR.isLeaguePosition(p, "England"),
				);
			}
			for (const round of [0, 1, 3]) {
				expect(() => CALENDAR.positionOfPlayoffRound(round, country)).toThrow();
				expect(playoffStageOf(round, country)).toBeNull();
			}
		},
	);
});

describe("playoffStageOf", () => {
	const stages = (country: string, playout = false) =>
		[0, 1, 2, 3, 4, 5].map((r) => playoffStageOf(r, country, playout));

	it("names the rounds of each country, null outside them", () => {
		expect(stages("England")).toEqual([
			null,
			"semi1",
			"semi2",
			"final",
			null,
			null,
		]);
		expect(stages("Spain")).toEqual([
			null,
			"semi1",
			"semi2",
			"final1",
			"final2",
			null,
		]);
	});

	it("the play-out has two legs and no final", () => {
		expect(stages("Spain", true)).toEqual([
			null,
			"playout1",
			"playout2",
			null,
			null,
			null,
		]);
	});
});

describe("cups of two countries (copa-del-rey p1)", () => {
	const COPA = COPA_DEL_REY_ID;

	it("the Copa del Rey changes no position of the season", () => {
		const { [COPA]: _copa, ...english } = CUP_SLOTS;
		const before = calendarOf(english);
		expect(CALENDAR.SEASON_END_POSITION).toBe(before.SEASON_END_POSITION);
		for (let p = 0; p <= 70; p++) {
			expect(CALENDAR.leagueStepOf(p)).toBe(before.leagueStepOf(p));
			expect(CALENDAR.isCupPosition(p)).toBe(before.isCupPosition(p));
			expect(CALENDAR.cupAt(p, ENG)).toEqual(before.cupAt(p, ENG));
			for (const c of [ENG, "Spain"]) {
				expect(CALENDAR.playoffRoundOf(p, c)).toBe(before.playoffRoundOf(p, c));
				expect(CALENDAR.isLeaguePosition(p, c)).toBe(
					before.isLeaguePosition(p, c),
				);
			}
		}
	});

	it("rounds at 7, 15, 22, 30, 35, 42, 49, 53, 61, each beside an English one", () => {
		const positions = [7, 15, 22, 30, 35, 42, 49, 53, 61];
		expect(CALENDAR.cupRounds(COPA)).toBe(9);
		positions.forEach((p, i) => {
			expect(CALENDAR.positionOfCupRound(COPA, i + 1)).toBe(p);
			expect(CALENDAR.cupAt(p, "Spain")).toEqual({ cup: COPA, round: i + 1 });
			expect(CALENDAR.cupsAt(p)).toEqual([
				CALENDAR.cupAt(p, ENG),
				{ cup: COPA, round: i + 1 },
			]);
		});
		// Only an English cup there, and a league position.
		expect(CALENDAR.cupAt(3, "Spain")).toBeNull();
		expect(CALENDAR.cupsAt(3)).toEqual([{ cup: LEAGUE_CUP_ID, round: 1 }]);
		expect(CALENDAR.cupsAt(4)).toEqual([]);
	});

	it("two cups of one country after a step throw, of two countries share a position", () => {
		expect(() =>
			calendarOf({ [LEAGUE_CUP_ID]: [5], [FA_CUP_ID]: [5], [COPA]: [5] }),
		).toThrow(/two cups of England/);
		const shared = calendarOf({ [LEAGUE_CUP_ID]: [5, 9], [COPA]: [5, 7] });
		expect(shared.positionOfLeagueStep(WORLD_STEPS)).toBe(WORLD_STEPS + 3);
		expect(shared.positionOfCupRound(COPA, 2)).toBe(9);
		expect(shared.positionOfCupRound(LEAGUE_CUP_ID, 2)).toBe(12);
	});

	it("every Spanish league plays in the step of each Copa round", () => {
		for (const rounds of [34, 38, 42]) {
			for (const s of COPA_DEL_REY_AFTER_LEAGUE_STEPS) {
				expect(
					roundsAtStep(s, rounds, "Spain"),
					`${rounds} rounds, step ${s}`,
				).toHaveLength(1);
			}
		}
	});
});

describe("super cups (super-cups p1)", () => {
	const {
		[COMMUNITY_SHIELD_ID]: _shield,
		[SUPERCOPA_ID]: _supercopa,
		...drawn
	} = CUP_SLOTS;
	const before = calendarOf(drawn);

	it("positions 1-66 and those of the drawn cups are as without them", () => {
		expect(CALENDAR.SEASON_END_POSITION).toBe(66);
		expect(CALENDAR.PLAYOFF_POSITIONS).toEqual(before.PLAYOFF_POSITIONS);
		for (let p = 1; p <= 70; p++) {
			expect(CALENDAR.leagueStepOf(p)).toBe(before.leagueStepOf(p));
			expect(CALENDAR.upcomingLeagueStep(p)).toBe(before.upcomingLeagueStep(p));
			expect(CALENDAR.isCupPosition(p)).toBe(before.isCupPosition(p));
			expect(CALENDAR.cupAt(p, ENG)).toEqual(before.cupAt(p, ENG));
			for (const c of [ENG, "Spain"]) {
				expect(CALENDAR.playoffRoundOf(p, c)).toBe(before.playoffRoundOf(p, c));
				expect(CALENDAR.isLeaguePosition(p, c)).toBe(
					before.isLeaguePosition(p, c),
				);
			}
			if (p !== 20 && p !== 27) {
				expect(CALENDAR.cupsAt(p)).toEqual(before.cupsAt(p));
			}
		}
		for (const s of ALL_STEPS) {
			expect(CALENDAR.positionOfLeagueStep(s)).toBe(
				before.positionOfLeagueStep(s),
			);
		}
		for (const cup of before.cups) {
			for (let r = 1; r <= before.cupRounds(cup); r++) {
				expect(CALENDAR.positionOfCupRound(cup, r)).toBe(
					before.positionOfCupRound(cup, r),
				);
				expect(CALENDAR.cupDrawPosition(cup, r)).toBe(
					before.cupDrawPosition(cup, r),
				);
			}
		}
	});

	it("position 0 is the Community Shield and nothing else", () => {
		const shield = { cup: COMMUNITY_SHIELD_ID, round: 1 };
		expect(SEASON_START_POSITION).toBe(0);
		expect(CALENDAR.positionOfCupRound(COMMUNITY_SHIELD_ID, 1)).toBe(0);
		expect(CALENDAR.cupsAt(0)).toEqual([shield]);
		expect(CALENDAR.cupAt(0, ENG)).toEqual(shield);
		expect(CALENDAR.cupAt(0, "Spain")).toBeNull();
		expect(CALENDAR.leagueStepOf(0)).toBeNull();
		expect(CALENDAR.isLeaguePosition(0, ENG)).toBe(false);
		expect(CALENDAR.upcomingLeagueStep(0)).toBe(1);
		expect(() => CALENDAR.upcomingLeagueStep(-1)).toThrow(/below 0/);
		expect(revealPosition(0, 38, ENG)).toBe(0);
		expect(isWinterWindowWrite(0, 1)).toBe(false);
		// Without a cup before the leagues nothing is there.
		expect(before.isCupPosition(0)).toBe(false);
		expect(before.cupsAt(0)).toEqual([]);
	});

	it("the Supercopa is at 20 and 27, each beside an English cup", () => {
		[20, 27].forEach((p, i) => {
			const supercopa = { cup: SUPERCOPA_ID, round: i + 1 };
			expect(CALENDAR.positionOfCupRound(SUPERCOPA_ID, i + 1)).toBe(p);
			expect(CALENDAR.cupAt(p, "Spain")).toEqual(supercopa);
			expect(CALENDAR.cupAt(p, ENG)).not.toBeNull();
			expect(CALENDAR.cupsAt(p)).toEqual([CALENDAR.cupAt(p, ENG), supercopa]);
		});
	});

	it("the pairs are known from 0, 19 and 21 on", () => {
		expect(CALENDAR.cupDrawPosition(COMMUNITY_SHIELD_ID, 1)).toBe(0);
		expect(CALENDAR.cupDrawPosition(SUPERCOPA_ID, 1)).toBe(19);
		expect(CALENDAR.cupDrawPosition(SUPERCOPA_ID, 2)).toBe(21);
	});

	it("every Spanish league plays in the steps before the Supercopa rounds", () => {
		for (const rounds of [34, 38, 42]) {
			for (const s of SUPERCOPA_AFTER_LEAGUE_STEPS) {
				expect(
					roundsAtStep(s, rounds, "Spain"),
					`${rounds} rounds, step ${s}`,
				).toHaveLength(1);
			}
		}
	});

	it("the summer is position 0, and 1 of careers from before it", () => {
		expect([0, 1, 2, 32].map(isSummerPosition)).toEqual([
			true,
			true,
			false,
			false,
		]);
	});

	it("a league is over after its last round, also in a country without play-offs", () => {
		for (const country of ["England", "Spain", "Italy", "Portugal"]) {
			const last = CALENDAR.positionOfLeagueStep(lastLeagueStepOf(country));
			expect(isLeagueOver(last, country), country).toBe(false);
			for (let p = last + 1; p <= CALENDAR.SEASON_END_POSITION; p++) {
				expect(isLeagueOver(p, country), `${country} ${p}`).toBe(true);
			}
		}
		expect(CALENDAR.playoffRoundOf(63, "Italy")).toBeNull();
		expect(isLeagueOver(63, "Italy")).toBe(true);
	});
});
