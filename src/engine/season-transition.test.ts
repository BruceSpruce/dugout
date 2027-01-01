import { describe, expect, it } from "vitest";

import { CAREER_LEAGUES, isMarketCountry } from "./career-leagues";
import {
	CAREER_LEAGUE_SIZES,
	CAREER_RULES,
	type CareerLeagueId,
	type PlayedLeg,
	playoffSemis,
	type TransitionInput,
	tieWinner,
	transitionWorld,
} from "./season-transition";
import {
	type SpanishInput,
	spanishFinals,
	spanishSemis,
} from "./spanish-transition";

const LEAGUES: CareerLeagueId[] = [39, 40, 41, 42, 900001, 900002];

/** Club in `place` (1-based) of league number `index` of LEAGUES. */
const club = (leagueApiId: CareerLeagueId, place: number) =>
	(LEAGUES.indexOf(leagueApiId) + 1) * 100 + place;

const tableOf = (id: CareerLeagueId) =>
	Array.from({ length: CAREER_LEAGUE_SIZES[id] }, (_, i) => club(id, i + 1));

const input = (seed = 1): TransitionInput => ({
	tables: Object.fromEntries(LEAGUES.map((id) => [id, tableOf(id)])),
	playoffWinners: { 40: club(40, 6), 41: club(41, 3), 42: club(42, 5) },
	seed,
});

const SEEDS = Array.from({ length: 50 }, (_, i) => i + 1);

describe("transitionWorld", () => {
	it("keeps the league sizes, every club in exactly one league", () => {
		const before = Object.values(input().tables).flat();
		for (const seed of SEEDS) {
			const { leagues } = transitionWorld(input(seed));
			expect(LEAGUES.map((id) => leagues[id]?.length)).toEqual([
				20, 24, 24, 24, 24, 24,
			]);
			const after = Object.values(leagues).flat();
			expect(after).toHaveLength(before.length);
			expect(new Set(after)).toEqual(new Set(before));
		}
	});

	it("moves 3 and 3, 3 and 3, 4 and 4, 2 and 2 clubs between the levels", () => {
		const { moves } = transitionWorld(input());
		const level = (id: CareerLeagueId) => Math.min(LEAGUES.indexOf(id), 4);
		const count = (from: number, to: number) =>
			moves.filter((m) => level(m.from) === from && level(m.to) === to).length;
		expect([count(0, 1), count(1, 0)]).toEqual([3, 3]);
		expect([count(1, 2), count(2, 1)]).toEqual([3, 3]);
		expect([count(2, 3), count(3, 2)]).toEqual([4, 4]);
		expect([count(3, 4), count(4, 3)]).toEqual([2, 2]);
		expect(moves).toHaveLength(24);
		expect(new Set(moves.map((m) => m.clubId)).size).toBe(24);
	});

	it("moves the clubs in the places of the rules and the playoff winners", () => {
		const { moves, leagues } = transitionWorld(input());
		const from = (id: CareerLeagueId) =>
			moves.filter((m) => m.from === id).map((m) => [m.clubId, m.to, m.kind]);
		expect(from(39)).toEqual([
			[club(39, 18), 40, "relegated"],
			[club(39, 19), 40, "relegated"],
			[club(39, 20), 40, "relegated"],
		]);
		expect(from(40)).toEqual([
			[club(40, 1), 39, "promoted"],
			[club(40, 2), 39, "promoted"],
			[club(40, 6), 39, "playoff"],
			[club(40, 22), 41, "relegated"],
			[club(40, 23), 41, "relegated"],
			[club(40, 24), 41, "relegated"],
		]);
		expect(from(41)).toEqual([
			[club(41, 1), 40, "promoted"],
			[club(41, 2), 40, "promoted"],
			[club(41, 3), 40, "playoff"],
			[club(41, 21), 42, "relegated"],
			[club(41, 22), 42, "relegated"],
			[club(41, 23), 42, "relegated"],
			[club(41, 24), 42, "relegated"],
		]);
		expect(from(42).slice(0, 4)).toEqual([
			[club(42, 1), 41, "promoted"],
			[club(42, 2), 41, "promoted"],
			[club(42, 3), 41, "promoted"],
			[club(42, 5), 41, "playoff"],
		]);
		for (const m of moves) {
			expect(leagues[m.to]).toContain(m.clubId);
			expect(leagues[m.from]).not.toContain(m.clubId);
		}
	});

	it("promotes the winners of both pool groups to League Two", () => {
		const { moves } = transitionWorld(input());
		for (const group of [900001, 900002] as const) {
			expect(moves.filter((m) => m.from === group)).toEqual([
				{ clubId: club(group, 1), from: group, to: 42, kind: "promoted" },
			]);
		}
	});

	it("sends one League Two relegated club to each pool group, drawn from the seed", () => {
		const toA = new Set<number>();
		for (const seed of SEEDS) {
			const down = transitionWorld(input(seed)).moves.filter(
				(m) => m.from === 42 && m.kind === "relegated",
			);
			expect(down.map((m) => m.clubId)).toEqual([club(42, 23), club(42, 24)]);
			expect(down.map((m) => m.to).sort()).toEqual([900001, 900002]);
			toA.add(down.find((m) => m.to === 900001)?.clubId ?? 0);
		}
		// both clubs reach group A for some seed
		expect(toA).toEqual(new Set([club(42, 23), club(42, 24)]));
	});

	it("gives the same world for the same input, clubs by ascending id", () => {
		expect(transitionWorld(input(9))).toEqual(transitionWorld(input(9)));
		for (const clubs of Object.values(transitionWorld(input(9)).leagues)) {
			expect(clubs).toEqual([...clubs].sort((x, y) => x - y));
		}
	});

	it("rejects a short or missing table, a repeated club and a wrong playoff winner", () => {
		const short = input();
		short.tables[41] = tableOf(41).slice(1);
		expect(() => transitionWorld(short)).toThrow(/league 41/);

		const missing = input();
		delete missing.tables[900002];
		expect(() => transitionWorld(missing)).toThrow(/league 900002/);

		const twice = input();
		twice.tables[40] = [club(39, 1), ...tableOf(40).slice(1)];
		expect(() => transitionWorld(twice)).toThrow(/two table places/);

		const outside = input();
		outside.playoffWinners[40] = club(40, 2);
		expect(() => transitionWorld(outside)).toThrow(/playoff winner/);

		const none = input();
		delete none.playoffWinners[42];
		expect(() => transitionWorld(none)).toThrow(/league 42/);
	});
});

describe("transitionWorld with Spain", () => {
	const SPAIN = CAREER_LEAGUES.filter((l) => l.country === "Spain").map(
		(l) => l.leagueApiId as CareerLeagueId,
	);
	/** Club ids of Spain, apart from the English ones. */
	const spanish = (id: CareerLeagueId) =>
		Array.from(
			{ length: CAREER_LEAGUE_SIZES[id] },
			(_, i) => 10_000 + 100 * SPAIN.indexOf(id) + 50 - i,
		);
	/** Without reserve teams, every club at one spot; the away club of a first leg wins the tie. */
	const spain = (seed: number): NonNullable<TransitionInput["spain"]> => {
		const spot = { lat: 40, lon: -3 };
		const own: SpanishInput = {
			tables: Object.fromEntries(
				SPAIN.map((id) => [
					id,
					spanish(id).map((clubId, i) => ({
						clubId,
						points: 90 - i,
						goalDiff: 0,
						goalsFor: 30,
					})),
				]),
			),
			seniors: new Map(),
			locations: new Map(SPAIN.flatMap(spanish).map((c) => [c, spot])),
			centres: Object.fromEntries(SPAIN.map((id) => [id, spot])),
			seed,
		};
		const ties = spanishSemis(own);
		const won = (kind: string) =>
			ties.filter((t) => t.kind === kind).map((t) => t.away);
		const semis = won("semi");
		return {
			input: own,
			outcomes: {
				semis,
				finals: spanishFinals(own, semis).map((t) => t.away),
				playout: won("playout"),
			},
		};
	};
	const both = (seed = 1): TransitionInput => ({
		...input(seed),
		tables: {
			...input(seed).tables,
			...Object.fromEntries(SPAIN.map((id) => [id, spanish(id)])),
		},
		spain: spain(seed),
	});

	it("keeps the sizes, every club in one league of its own country", () => {
		const { leagues, moves } = transitionWorld(both());
		expect(Object.keys(leagues)).toHaveLength(20);
		for (const id of SPAIN) {
			expect(leagues[id]).toHaveLength(CAREER_LEAGUE_SIZES[id]);
		}
		expect(
			SPAIN.flatMap((id) => leagues[id] ?? []).sort((x, y) => x - y),
		).toEqual(SPAIN.flatMap(spanish).sort((x, y) => x - y));
		// 3, 4, 10 and 27 clubs down and up.
		const own = moves.filter((m) => SPAIN.includes(m.from));
		expect(own.filter((m) => m.kind === "relegated")).toHaveLength(44);
		expect(own.filter((m) => m.kind !== "relegated")).toHaveLength(44);
		expect(own.every((m) => SPAIN.includes(m.to))).toBe(true);
	});

	it("gives England the same moves with Spain and without it", () => {
		for (const seed of SEEDS) {
			const alone = transitionWorld(input(seed));
			const { leagues, moves } = transitionWorld(both(seed));
			expect(moves.filter((m) => LEAGUES.includes(m.from))).toEqual(
				alone.moves,
			);
			for (const id of LEAGUES) expect(leagues[id]).toEqual(alone.leagues[id]);
			expect(Object.keys(alone.leagues)).toHaveLength(LEAGUES.length);
			expect([alone.blocked, alone.dragged]).toEqual([[], []]);
		}
	});

	it("still needs every English league, and a whole table of a Spanish one", () => {
		const missing = both();
		delete missing.tables[41];
		expect(() => transitionWorld(missing)).toThrow(/league 41/);
		const short = both();
		short.tables[141] = spanish(141).slice(1);
		expect(() => transitionWorld(short)).toThrow(/league 141/);
	});

	it("passes the background leagues on with the same clubs; one without a table is left out", () => {
		const BACKGROUND = CAREER_LEAGUES.filter(
			(l) => !isMarketCountry(l.country),
		).map((l) => l.leagueApiId as CareerLeagueId);
		expect(BACKGROUND).toEqual([135, 78, 61, 88, 94]);
		const own = (id: CareerLeagueId) =>
			Array.from(
				{ length: CAREER_LEAGUE_SIZES[id] },
				(_, i) => 50_000 + 100 * BACKGROUND.indexOf(id) + 50 - i,
			);
		for (const base of [input(3), both(3)]) {
			const without = transitionWorld(base);
			for (const ids of [BACKGROUND, BACKGROUND.slice(1, 3)]) {
				const next = transitionWorld({
					...base,
					tables: {
						...base.tables,
						...Object.fromEntries(ids.map((id) => [id, own(id)])),
					},
				});
				expect(next).toEqual({
					...without,
					leagues: {
						...without.leagues,
						...Object.fromEntries(
							ids.map((id) => [id, own(id).sort((x, y) => x - y)]),
						),
					},
				});
			}
		}
		const short = both();
		short.tables[78] = own(78).slice(1);
		expect(() => transitionWorld(short)).toThrow(/league 78/);
		const twice = both();
		twice.tables[78] = [club(39, 1), ...own(78).slice(1)];
		expect(() => transitionWorld(twice)).toThrow(/two table places/);
	});

	it("needs Spain's play-offs and club data with its tables", () => {
		const { spain: _spain, ...rest } = both();
		expect(() => transitionWorld(rest)).toThrow(/Spain/);
	});
});

describe("playoffSemis", () => {
	it.each([40, 41] as const)("league %i: 6 v 3 and 5 v 4", (id) => {
		expect(playoffSemis(id, tableOf(id))).toEqual([
			{ home: club(id, 6), away: club(id, 3) },
			{ home: club(id, 5), away: club(id, 4) },
		]);
	});

	it("League Two: 7 v 4 and 6 v 5", () => {
		expect(playoffSemis(42, tableOf(42))).toEqual([
			{ home: club(42, 7), away: club(42, 4) },
			{ home: club(42, 6), away: club(42, 5) },
		]);
	});

	it("throws for a league without a playoff and a short table", () => {
		for (const id of LEAGUES.filter((id) => !CAREER_RULES[id].playoff)) {
			expect(() => playoffSemis(id, tableOf(id))).toThrow(/no playoff/);
		}
		expect(() => playoffSemis(999, [])).toThrow(/no playoff/);
		expect(() => playoffSemis(40, [1, 2, 3])).toThrow(/place/);
	});
});

describe("tieWinner", () => {
	// Club 6 hosts the first leg, club 3 the second.
	const first = (homeGoals: number, awayGoals: number): PlayedLeg => ({
		home: 6,
		away: 3,
		homeGoals,
		awayGoals,
	});
	const second = (
		homeGoals: number,
		awayGoals: number,
		penalties?: PlayedLeg["penalties"],
	): PlayedLeg => ({
		home: 3,
		away: 6,
		homeGoals,
		awayGoals,
		...(penalties ? { penalties } : {}),
	});

	it("takes the goals of both legs", () => {
		expect(tieWinner(first(2, 0), second(1, 0))).toBe(6);
		expect(tieWinner(first(0, 1), second(0, 0))).toBe(3);
		expect(tieWinner(first(1, 0), second(3, 1))).toBe(3);
	});

	it("has no away-goals rule", () => {
		// 2:1 and 2:1: level on aggregate although club 6 scored away
		expect(() => tieWinner(first(2, 1), second(2, 1))).toThrow(/shootout/);
	});

	it("counts the extra-time goals of the second leg", () => {
		// 1:0 after 90 minutes levels the tie, 2:0 after 120
		expect(tieWinner(first(1, 0), second(2, 0))).toBe(3);
		expect(tieWinner(first(1, 0), second(1, 2))).toBe(6);
	});

	it("decides a level tie on the second leg's shootout", () => {
		expect(tieWinner(first(1, 0), second(1, 0, { home: 5, away: 4 }))).toBe(3);
		expect(tieWinner(first(1, 0), second(1, 0, { home: 2, away: 4 }))).toBe(6);
	});

	it("gives a level tie after extra time without a shootout to the second leg's home club", () => {
		const after = { ...second(1, 0), extraTime: true };
		expect(tieWinner(first(1, 0), after)).toBe(3);
		// A shootout still decides, and without extra time it stays an error.
		expect(
			tieWinner(first(1, 0), { ...after, penalties: { home: 2, away: 4 } }),
		).toBe(6);
		expect(() => tieWinner(first(1, 0), second(1, 0))).toThrow(/shootout/);
	});

	it("throws for legs that do not swap the clubs and a drawn shootout", () => {
		expect(() => tieWinner(first(1, 0), first(1, 0))).toThrow(/swap/);
		expect(() =>
			tieWinner(first(0, 0), second(0, 0, { home: 3, away: 3 })),
		).toThrow(/shootout/);
	});
});
