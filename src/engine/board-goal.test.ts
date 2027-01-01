import { describe, expect, it } from "vitest";
import { flatValues } from "./__fixtures__/attribute-values";

import type { PlayerAttributes, Position } from "./attributes";
import {
	BOARD_GOAL,
	bonusStake,
	cupBonus,
	evaluateGoal,
	expectedPlaces,
	type GoalId,
	goalFor,
	goalLadder,
	previousPlacesAfterMoves,
	seasonBonuses,
	squadScore,
} from "./board-goal";
import {
	CAREER_LEAGUE_SIZES,
	CAREER_RULES,
	type CareerLeagueId,
	transitionWorld,
} from "./season-transition";
import {
	COMMUNITY_SHIELD_ID,
	COPA_DEL_REY_ID,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
	SUPERCOPA_ID,
} from "./world-calendar";

const LEAGUES: CareerLeagueId[] = [39, 40, 41, 42, 900001, 900002];

const player = (
	playerId: number,
	position: Position,
	overall: number,
): PlayerAttributes => ({
	playerId,
	name: `P${playerId}`,
	clubId: 1,
	position,
	minutes: 0,
	attack: overall,
	creativity: overall,
	defense: overall,
	goalkeeping: overall,
	discipline: overall,
	overall,
	values: flatValues(overall),
	heightCm: null,
});

/** A 1-4-4-2 eleven of overall 60 (ids 1..11) and `bench` midfielders of overall 40 (ids 12..). */
const squad = (bench = 11) => [
	player(1, "Goalkeeper", 60),
	...[2, 3, 4, 5].map((id) => player(id, "Defender", 60)),
	...[6, 7, 8, 9].map((id) => player(id, "Midfielder", 60)),
	...[10, 11].map((id) => player(id, "Attacker", 60)),
	...Array.from({ length: bench }, (_, i) => player(12 + i, "Midfielder", 40)),
];

describe("squadScore", () => {
	it("blends the best eleven and the eleven with the most minutes", () => {
		const minutes = new Map(
			Array.from({ length: 11 }, (_, i) => [12 + i, 900]),
		);
		expect(squadScore(squad(), minutes)).toBeCloseTo(0.7 * 60 + 0.3 * 40, 12);
	});

	it("without minutes takes the highest overall for the most used eleven", () => {
		expect(squadScore(squad(), new Map())).toBeCloseTo(60, 12);
	});

	it("breaks equal minutes by overall and ignores the imported minutes", () => {
		const players = squad().map((p) => ({
			...p,
			minutes: p.overall === 40 ? 3000 : 0,
		}));
		const minutes = new Map(players.map((p) => [p.playerId, 90]));
		expect(squadScore(players, minutes)).toBeCloseTo(60, 12);
	});

	it("is 0 for an empty squad", () => {
		expect(squadScore([], new Map())).toBe(0);
	});
});

describe("expectedPlaces", () => {
	const places = (
		clubs: [clubId: number, score: number, previousPlace: number][],
		seed = 1,
	) =>
		expectedPlaces({
			clubs: clubs.map(([clubId, score, previousPlace]) => ({
				clubId,
				score,
				previousPlace,
			})),
			seed,
		});

	// Scores further apart than the luck can bridge.
	it("mixes the squad place and last year's place; a tie goes to the squad", () => {
		const out = places([
			[1, 90, 3],
			[2, 70, 1],
			[3, 50, 2],
		]);
		// Values: 1 -> 2, 2 -> 1.5, 3 -> 2.5.
		expect([1, 2, 3].map((c) => out.get(c))).toEqual([2, 1, 3]);
		const tie = places([
			[1, 50, 1],
			[2, 90, 2],
		]);
		expect([tie.get(2), tie.get(1)]).toEqual([1, 2]);
	});

	it("renumbers last year's places 1..N", () => {
		const out = places([
			[1, 90, 24],
			[2, 70, 10],
			[3, 50, 24],
		]);
		// Previous 2, 1, 3: values 1.5, 1.5, 3; the tie goes to the better squad.
		expect([1, 2, 3].map((c) => out.get(c))).toEqual([1, 2, 3]);
	});

	it("draws the luck deterministically from the seed and the club", () => {
		const clubs = Array.from(
			{ length: 20 },
			(_, i) => [i + 1, 60, i + 1] as [number, number, number],
		);
		const first = places(clubs, 7);
		expect(places([...clubs].reverse(), 7)).toEqual(first);
		expect(places(clubs, 8)).not.toEqual(first);
		expect([...first.values()].sort((a, b) => a - b)).toEqual(
			clubs.map(([id]) => id),
		);
	});

	it("never lets the luck pass a gap above 1.05 / 0.95", () => {
		const ratio = (1 + BOARD_GOAL.luck) / (1 - BOARD_GOAL.luck);
		for (let seed = 1; seed <= 200; seed++) {
			const out = places(
				[
					[1, 50, 1],
					[2, 50 * ratio * 1.001, 1],
				],
				seed,
			);
			expect(out.get(2)).toBe(1);
		}
	});

	it("lets the luck swap close squads", () => {
		const firsts = new Set(
			Array.from({ length: 200 }, (_, seed) =>
				places(
					[
						[1, 60, 1],
						[2, 61, 1],
					],
					seed,
				).get(1),
			),
		);
		expect(firsts).toEqual(new Set([1, 2]));
	});
});

describe("previousPlacesAfterMoves", () => {
	const club = (leagueApiId: CareerLeagueId, place: number) =>
		(LEAGUES.indexOf(leagueApiId) + 1) * 100 + place;
	const tables = Object.fromEntries(
		LEAGUES.map((id) => [
			id,
			Array.from({ length: CAREER_LEAGUE_SIZES[id] }, (_, i) =>
				club(id, i + 1),
			),
		]),
	);
	const { leagues, moves } = transitionWorld({
		tables,
		playoffWinners: { 40: club(40, 6), 41: club(41, 3), 42: club(42, 5) },
		seed: 1,
	});
	const places = previousPlacesAfterMoves({ leagues, tables, moves });
	const order = (id: CareerLeagueId) =>
		[...(leagues[id] ?? [])].sort(
			(a, b) => (places.get(a) ?? 0) - (places.get(b) ?? 0),
		);

	it("numbers every league 1..N", () => {
		for (const id of LEAGUES) {
			expect(order(id).map((c) => places.get(c))).toEqual(
				Array.from({ length: CAREER_LEAGUE_SIZES[id] }, (_, i) => i + 1),
			);
		}
	});

	it("orders relegated, then staying, then promoted clubs", () => {
		const championship = order(40);
		expect(championship.slice(0, 4)).toEqual([
			club(39, 18),
			club(39, 19),
			club(39, 20),
			club(40, 3),
		]);
		expect(championship.slice(-3)).toEqual([
			club(41, 1),
			club(41, 2),
			club(41, 3),
		]);
		expect(order(39).slice(-3)).toEqual([
			club(40, 1),
			club(40, 2),
			club(40, 6),
		]);
	});

	it("puts the two pool champions last in League Two, group A first", () => {
		expect(order(42).slice(-2)).toEqual([club(900001, 1), club(900002, 1)]);
	});

	it("puts the club relegated into a pool group first", () => {
		for (const id of [900001, 900002] as const) {
			const first = order(id)[0] as number;
			expect([club(42, 23), club(42, 24)]).toContain(first);
			expect(order(id)[1]).toBe(club(id, 2));
		}
	});

	it("throws for a club without an old place", () => {
		expect(() =>
			previousPlacesAfterMoves({ leagues: { 39: [1] }, tables: {}, moves: [] }),
		).toThrow("club 1");
	});
});

describe("goalLadder", () => {
	const ladder = (id: number) => goalLadder(id).map((r) => [r.id, r.place]);

	it("has the rungs of every league, hardest first", () => {
		expect(ladder(39)).toEqual([
			["title", 1],
			["topFour", 4],
			["europe", 7],
			["upperHalf", 10],
			["midTable", 14],
			["survival", 17],
		]);
		const division = (promotion: number, playoffs: number, last: number) => [
			["title", 1],
			["promotion", promotion],
			["playoffs", playoffs],
			["upperHalf", 12],
			["midTable", 17],
			["survival", last],
		];
		expect(ladder(40)).toEqual(division(2, 6, 21));
		expect(ladder(41)).toEqual(division(2, 6, 20));
		expect(ladder(42)).toEqual(division(3, 7, 22));
		for (const id of [900001, 900002]) {
			expect(ladder(id)).toEqual([
				["title", 1],
				["topSix", 6],
				["upperHalf", 12],
				["midTable", 18],
			]);
		}
	});

	it("has a ladder per Spanish tier", () => {
		const rungs = (...places: [string, number][]) => places;
		expect(ladder(140)).toEqual(
			rungs(
				["title", 1],
				["topFour", 4],
				["europe", 8],
				["upperHalf", 10],
				["midTable", 14],
				["survival", 17],
			),
		);
		expect(ladder(141)).toEqual(
			rungs(
				["title", 1],
				["promotion", 2],
				["playoffs", 6],
				["upperHalf", 11],
				["midTable", 16],
				["survival", 18],
			),
		);
		for (const id of [435, 436]) {
			expect(ladder(id)).toEqual(
				rungs(
					["title", 1],
					["playoffs", 5],
					["upperHalf", 10],
					["midTable", 13],
					["survival", 15],
				),
			);
		}
		// Place 13 plays the play-out: 12 is the last safe one.
		for (const id of [875, 876, 877, 878, 879]) {
			expect(ladder(id)).toEqual(
				rungs(
					["title", 1],
					["playoffs", 5],
					["upperHalf", 9],
					["survival", 12],
				),
			);
		}
		for (const id of [900011, 900015]) {
			expect(ladder(id)).toEqual(
				rungs(
					["title", 1],
					["promotion", 5],
					["upperHalf", 9],
					["midTable", 14],
				),
			);
		}
	});

	it("a success last season counts in the same tier in Spain, in the same league in England", () => {
		const goal = (leagueApiId: number, last: number) =>
			goalFor({
				leagueApiId,
				expectedPlace: 11,
				previous: { leagueApiId: last, goal: "survival", outcome: "met" },
			}).goal;
		expect(goal(875, 875)).toBe("upperHalf");
		expect(goal(875, 879)).toBe("upperHalf");
		expect(goal(875, 435)).toBe("survival");
		expect(goal(875, 42)).toBe("survival");
		expect(goal(900001, 900001)).not.toBe(goal(900001, 900002));
	});

	it("agrees with the rules of the season transition", () => {
		for (const id of LEAGUES) {
			const rules = CAREER_RULES[id];
			for (const r of goalLadder(id)) {
				if (r.id === "promotion") expect(r.place).toBe(rules.promoted);
				if (r.id === "playoffs") expect(r.place).toBe(rules.playoff?.[1]);
				if (r.id === "survival") {
					expect(r.place).toBe(CAREER_LEAGUE_SIZES[id] - rules.relegated);
				}
			}
		}
	});

	it("ends the ladder of a background league at about three quarters, without survival", () => {
		const places = (id: number) => goalLadder(id).map((r) => [r.id, r.place]);
		expect(places(135)).toEqual([
			["title", 1],
			["topFour", 4],
			["europe", 6],
			["upperHalf", 10],
			["midTable", 15],
		]);
		for (const id of [78, 61]) {
			expect(places(id).slice(2)).toEqual([
				["europe", 6],
				["upperHalf", 9],
				["midTable", 14],
			]);
		}
		for (const id of [88, 94]) {
			expect(places(id)).toEqual([
				["title", 1],
				["europe", 4],
				["upperHalf", 9],
				["midTable", 14],
			]);
		}
	});

	it("throws for a league outside the career world", () => {
		expect(() => goalLadder(79)).toThrow("79");
	});
});

describe("goalFor", () => {
	const main = (leagueApiId: number, expectedPlace: number) =>
		goalFor({ leagueApiId, expectedPlace }).goal;

	it("never makes the title the main goal", () => {
		expect(goalFor({ leagueApiId: 39, expectedPlace: 1 })).toEqual({
			goal: "topFour",
			extraGoal: "title",
		});
		expect(goalFor({ leagueApiId: 900001, expectedPlace: 1 })).toEqual({
			goal: "topSix",
			extraGoal: "title",
		});
	});

	it("takes the hardest rung covering the expected place", () => {
		expect([4, 5, 7, 8, 17].map((p) => main(39, p))).toEqual([
			"topFour",
			"europe",
			"europe",
			"upperHalf",
			"survival",
		]);
		expect([2, 3, 6, 7].map((p) => main(40, p))).toEqual([
			"promotion",
			"playoffs",
			"playoffs",
			"upperHalf",
		]);
	});

	it("falls back to the easiest rung", () => {
		expect(goalFor({ leagueApiId: 42, expectedPlace: 24 })).toEqual({
			goal: "survival",
			extraGoal: "midTable",
		});
		expect(main(39, 20)).toBe("survival");
		expect(main(900002, 24)).toBe("midTable");
	});

	const nextGoal = (
		outcome: "failed" | "met" | "exceeded",
		goal: GoalId,
		expectedPlace: number,
		leagueApiId = 40,
	) =>
		goalFor({
			leagueApiId: 40,
			expectedPlace,
			previous: { leagueApiId, goal, outcome },
		}).goal;

	it("goes one rung higher after a success, without adding up", () => {
		expect(nextGoal("met", "upperHalf", 10)).toBe("playoffs");
		expect(nextGoal("exceeded", "upperHalf", 10)).toBe("playoffs");
		// Already raised last season: still one rung above the computed one.
		expect(nextGoal("met", "playoffs", 10)).toBe("playoffs");
		expect(nextGoal("met", "promotion", 1)).toBe("promotion");
	});

	it("returns to the computed rung after a failure or a new league", () => {
		expect(nextGoal("failed", "playoffs", 10)).toBe("upperHalf");
		expect(nextGoal("exceeded", "survival", 10, 41)).toBe("upperHalf");
	});
});

describe("evaluateGoal", () => {
	const evaluate = (
		leagueApiId: number,
		goal: GoalId,
		extraGoal: GoalId,
		position: number,
		wonPlayoff = false,
	) => evaluateGoal({ leagueApiId, goal, extraGoal, position, wonPlayoff });

	it("judges the places at the thresholds", () => {
		expect(
			[1, 2, 4, 5].map((p) => evaluate(39, "topFour", "title", p)),
		).toEqual(["exceeded", "met", "met", "failed"]);
		expect([7, 8, 4].map((p) => evaluate(39, "europe", "topFour", p))).toEqual([
			"met",
			"failed",
			"exceeded",
		]);
		expect(
			[22, 23, 17].map((p) => evaluate(42, "survival", "midTable", p)),
		).toEqual(["met", "failed", "exceeded"]);
	});

	it("fails a promotion goal on place 4 with a lost play-off", () => {
		expect(evaluate(40, "promotion", "title", 4)).toBe("failed");
		expect(evaluate(40, "promotion", "title", 4, true)).toBe("met");
	});

	it("exceeds a play-off goal with a promotion from place 7", () => {
		expect(evaluate(42, "playoffs", "promotion", 7, true)).toBe("exceeded");
		expect(evaluate(42, "playoffs", "promotion", 7)).toBe("met");
	});

	it("throws for a goal outside the ladder", () => {
		expect(() => evaluate(39, "playoffs", "topFour", 1)).toThrow("playoffs");
	});
});

describe("seasonBonuses", () => {
	const bonuses = (
		outcome: "failed" | "met" | "exceeded",
		move: "promoted" | "playoff" | "relegated" | null,
		points = 100_000,
		tier = 1,
	) => seasonBonuses({ tier, outcome, move, points });

	it("pays the stakes of the tier", () => {
		expect([1, 2, 3, 4, 5].map((t) => bonuses("met", null, 0, t))).toEqual(
			[400, 120, 40, 4, 0.4].map((goalDelta) => ({
				goalDelta: expect.closeTo(goalDelta, 9),
				moveDelta: 0,
			})),
		);
		expect(bonuses("exceeded", "promoted")).toEqual({
			goalDelta: 600,
			moveDelta: 1000,
		});
		expect(bonuses("met", "playoff")).toEqual({
			goalDelta: 400,
			moveDelta: 1000,
		});
		expect(bonuses("failed", "relegated")).toEqual({
			goalDelta: -600,
			moveDelta: -1000,
		});
	});

	it("takes at most half of the points in penalties, the move first", () => {
		expect(bonuses("failed", "relegated", 2500)).toEqual({
			goalDelta: -250,
			moveDelta: -1000,
		});
		expect(bonuses("failed", "relegated", 1500)).toEqual({
			goalDelta: 0,
			moveDelta: -750,
		});
		expect(bonuses("failed", "relegated", 0)).toEqual({
			goalDelta: 0,
			moveDelta: 0,
		});
		expect(bonuses("failed", null, 400)).toEqual({
			goalDelta: -200,
			moveDelta: 0,
		});
	});
});

describe("cupBonus (league-cup p1, fa-cup p1)", () => {
	it("Puchar Ligi: 3 stawki ligi zwyciezcy: L2 = 200 x 0.01 x 3 = 6", () => {
		expect(BOARD_GOAL.bonus.cupWon).toBe(3);
		expect(cupBonus(4, LEAGUE_CUP_ID)).toBeCloseTo(6, 12);
		expect(cupBonus(1, LEAGUE_CUP_ID)).toBe(600);
		for (const tier of [1, 2, 3, 4]) {
			expect(cupBonus(tier, LEAGUE_CUP_ID)).toBeCloseTo(
				3 * bonusStake(tier),
				12,
			);
		}
	});

	it("FA Cup: 4 stawki ligi zwyciezcy (takze pula, tier 5)", () => {
		expect(BOARD_GOAL.bonus.faCupWon).toBe(4);
		expect(cupBonus(4, FA_CUP_ID)).toBeCloseTo(8, 12);
		expect(cupBonus(1, FA_CUP_ID)).toBe(800);
		for (const tier of [1, 2, 3, 4, 5]) {
			expect(cupBonus(tier, FA_CUP_ID)).toBeCloseTo(4 * bonusStake(tier), 12);
		}
	});

	it("Community Shield 1 stake, Supercopa 2 stakes of the winner's league", () => {
		expect(BOARD_GOAL.bonus.communityShieldWon).toBe(1);
		expect(BOARD_GOAL.bonus.supercopaWon).toBe(2);
		expect(cupBonus(1, COMMUNITY_SHIELD_ID)).toBe(200);
		expect(cupBonus(1, SUPERCOPA_ID)).toBe(400);
		expect(cupBonus(3, SUPERCOPA_ID)).toBeCloseTo(2 * bonusStake(3), 12);
	});

	it("Copa del Rey: 7 stakes of the winner's league", () => {
		expect(BOARD_GOAL.bonus.copaWon).toBe(7);
		expect(cupBonus(1, COPA_DEL_REY_ID)).toBe(1400);
		for (const tier of [1, 2, 3, 4]) {
			expect(cupBonus(tier, COPA_DEL_REY_ID)).toBeCloseTo(
				7 * bonusStake(tier),
				12,
			);
		}
	});
});
