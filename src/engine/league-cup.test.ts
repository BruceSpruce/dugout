import { describe, expect, it } from "vitest";

import {
	CUP_SEEDED_ROUNDS,
	CUP_TIER_SIZES,
	cupDraw,
	cupEntrants,
	cupMatchKind,
	cupRng,
	cupRoundDraw,
	cupRoundSize,
	cupSeededDraw,
	cupWinner,
} from "./league-cup";
import { createRng } from "./rng";
import { CUP_ROUNDS } from "./world-calendar";

/** Tier t has clubs t*100 + 1 .. t*100 + size, given in a scrambled order. */
const world = (sizes: Record<number, number> = CUP_TIER_SIZES) =>
	new Map(
		Object.entries(sizes).map(([t, n]) => [
			Number(t),
			Array.from({ length: n }, (_, i) => Number(t) * 100 + n - i),
		]),
	);
const tierOfClub = (clubId: number) => Math.floor(clubId / 100);

/** A whole cup with home winners only (winners = first club of each pair). */
const playCup = (gameId: number, seasonNo: number) => {
	const byTier = world();
	const rounds: number[][] = [];
	let winners: number[] = [];
	for (let round = 1; round <= CUP_ROUNDS; round++) {
		const entrants = cupEntrants(
			round,
			byTier,
			winners,
			cupRng(gameId, seasonNo, 1),
		);
		rounds.push(entrants);
		const pairs = cupDraw(entrants, cupRng(gameId, seasonNo, round + 100));
		winners = pairs.map((p) => cupWinner({ ...p, homeGoals: 1, awayGoals: 0 }));
	}
	return { rounds, champion: winners };
};

describe("league-cup (league-cup p1)", () => {
	it("rozmiary rund: 56 -> 28 + 36 = 64 -> 32 -> 16 -> 8 -> 4 -> 2", () => {
		expect([1, 2, 3, 4, 5, 6, 7].map(cupRoundSize)).toEqual([
			56, 64, 32, 16, 8, 4, 2,
		]);
		const { rounds, champion } = playCup(1, 1);
		expect(rounds.map((r) => r.length)).toEqual([56, 64, 32, 16, 8, 4, 2]);
		expect(champion).toHaveLength(1);
		const [first, second] = rounds;
		const tiers = (clubs: number[] = []) =>
			[1, 2, 3, 4].map((t) => clubs.filter((c) => tierOfClub(c) === t).length);
		expect(tiers(first)).toEqual([0, 8, 24, 24]);
		// Round 2: 28 winners of round 1, the other 16 tier-2 clubs and all 20 of tier 1.
		const newcomers = (second ?? []).filter((c) => !first?.includes(c));
		expect(tiers(newcomers)).toEqual([20, 16, 0, 0]);
		expect((second ?? []).length - newcomers.length).toBe(28);
		// Every club of tiers 1-4 enters exactly once.
		const entered = new Set([...(first ?? []), ...newcomers]);
		expect(entered.size).toBe(92);
	});

	it("zaden klub dwa razy w rundzie i w parach", () => {
		for (const gameId of [1, 2, 3]) {
			const { rounds } = playCup(gameId, 1);
			for (const [i, clubs] of rounds.entries()) {
				expect(new Set(clubs).size).toBe(clubs.length);
				const pairs = cupDraw(clubs, cupRng(gameId, 1, i + 1));
				const drawn = pairs.flatMap((p) => [p.home, p.away]);
				expect(new Set(drawn).size).toBe(clubs.length);
				expect([...drawn].sort()).toEqual([...clubs].sort());
			}
		}
	});

	it("losowanie deterministyczne dla ziarna, rozne dla innej gry, sezonu lub rundy", () => {
		const clubs = cupEntrants(1, world(), [], cupRng(5, 2, 1));
		expect(cupEntrants(1, world(), [], cupRng(5, 2, 1))).toEqual(clubs);
		const draw = cupDraw(clubs, cupRng(5, 2, 1));
		expect(cupDraw(clubs, cupRng(5, 2, 1))).toEqual(draw);
		for (const other of [cupRng(6, 2, 1), cupRng(5, 3, 1), cupRng(5, 2, 2)]) {
			expect(cupDraw(clubs, other)).not.toEqual(draw);
		}
		// The input order of the tiers does not matter.
		const reversed = new Map(
			[...world()].map(([t, c]) => [t, [...c].reverse()]),
		);
		expect(cupEntrants(1, reversed, [], cupRng(5, 2, 1))).toEqual(clubs);
		expect(playCup(9, 4)).toEqual(playCup(9, 4));
	});

	it("pierwszy klub pary u siebie", () => {
		const pairs = cupDraw([1, 2], createRng(1));
		expect(pairs).toHaveLength(1);
		const [pair] = pairs;
		expect(new Set([pair?.home, pair?.away])).toEqual(new Set([1, 2]));
		expect(() => cupDraw([1, 2, 3], createRng(1))).toThrow();
		expect(() => cupDraw([1, 1], createRng(1))).toThrow();
	});

	it("rzuca dla zlych rozmiarow tierow i zlych zwyciezcow", () => {
		const rng = () => cupRng(1, 1, 1);
		for (const sizes of <Record<number, number>[]>[
			{ 1: 20, 2: 24, 3: 24, 4: 23 },
			{ 1: 18, 2: 24, 3: 24, 4: 24 },
			{ 1: 20, 2: 24, 3: 24 },
		]) {
			expect(() => cupEntrants(1, world(sizes), [], rng())).toThrow();
		}
		const duplicated = world();
		duplicated.set(4, [...(duplicated.get(4) ?? []).slice(1), 401]);
		expect(() => cupEntrants(1, duplicated, [], rng())).toThrow();
		const first = cupEntrants(1, world(), [], rng());
		expect(() => cupEntrants(2, world(), first.slice(0, 27), rng())).toThrow();
		// A tier-2 club that was not drawn into round 1 cannot be its winner.
		const notDrawn = (world().get(2) ?? []).find((c) => !first.includes(c));
		expect(() =>
			cupEntrants(2, world(), [...first.slice(0, 27), notDrawn ?? 0], rng()),
		).toThrow();
		expect(() => cupEntrants(3, world(), [1, 2, 3], rng())).toThrow();
		expect(() => cupEntrants(8, world(), [], rng())).toThrow();
		expect(() => cupEntrants(0, world(), [], rng())).toThrow();
	});

	it("cupMatchKind: rundy 1-6 karne po 90', final neutralnie z dogrywka; zolte nie licza sie", () => {
		for (let round = 1; round <= 6; round++) {
			expect(cupMatchKind(round)).toEqual({
				extraTime: false,
				countYellows: false,
			});
		}
		expect(cupMatchKind(7)).toEqual({ neutral: true, countYellows: false });
		expect(() => cupMatchKind(8)).toThrow();
	});

	it("cupWinner: gole, potem karne", () => {
		const pair = { home: 1, away: 2 };
		expect(cupWinner({ ...pair, homeGoals: 2, awayGoals: 1 })).toBe(1);
		expect(cupWinner({ ...pair, homeGoals: 0, awayGoals: 1 })).toBe(2);
		expect(
			cupWinner({
				...pair,
				homeGoals: 1,
				awayGoals: 1,
				penalties: { home: 3, away: 4 },
			}),
		).toBe(2);
		expect(
			cupWinner({
				...pair,
				homeGoals: 2,
				awayGoals: 2,
				penalties: { home: 5, away: 4 },
			}),
		).toBe(1);
		expect(() => cupWinner({ ...pair, homeGoals: 1, awayGoals: 1 })).toThrow();
		expect(() =>
			cupWinner({
				...pair,
				homeGoals: 1,
				awayGoals: 1,
				penalties: { home: 3, away: 3 },
			}),
		).toThrow();
	});
});

describe("seeded draw of rounds 1-2 (cup-draw-live p1)", () => {
	const seeds = Array.from({ length: 200 }, (_, i) => i + 1);
	const round1 = (seed: number) =>
		cupEntrants(1, world(), [], cupRng(seed, 1, 1));
	/** Round 2: 28 arbitrary winners of round 1 plus the other 16 tier-2 and the 20 tier-1 clubs. */
	const round2 = (seed: number) => {
		const first = round1(seed);
		const winners = cupDraw(first, cupRng(seed, 1, 101)).map((p) => p.home);
		return cupEntrants(2, world(), winners, cupRng(seed, 1, 1));
	};

	it("round 1: every pair has one seeded and one unseeded club", () => {
		const unseeded = (c: number) => tierOfClub(c) === 4 || tierOfClub(c) === 3;
		for (const seed of seeds) {
			const clubs = round1(seed);
			expect(clubs).toHaveLength(56);
			const pairs = cupSeededDraw(clubs, tierOfClub, cupRng(seed, 1, 101));
			expect(pairs).toHaveLength(28);
			expect(new Set(pairs.flatMap((p) => [p.home, p.away])).size).toBe(56);
			for (const p of pairs) {
				const tiers = [tierOfClub(p.home), tierOfClub(p.away)].sort();
				expect(tiers[0] === 4 && tiers[1] === 4).toBe(false);
				expect(tiers[0] === 2 && tiers[1] === 2).toBe(false);
				// Exactly one of the pair is from the seeded pot (8 tier 2 + 20 tier 3).
				expect(unseeded(p.home) || unseeded(p.away)).toBe(true);
			}
			// The unseeded pot has 24 tier-4 clubs: each is paired with a tier-2 or tier-3 club.
			const t4 = pairs.filter(
				(p) => tierOfClub(p.home) === 4 || tierOfClub(p.away) === 4,
			);
			expect(t4).toHaveLength(24);
		}
	});

	it("round 2: all tier-1 clubs seeded, no tier1-tier1 pair", () => {
		for (const seed of seeds) {
			const clubs = round2(seed);
			expect(clubs).toHaveLength(64);
			const pairs = cupSeededDraw(clubs, tierOfClub, cupRng(seed, 1, 102));
			expect(pairs).toHaveLength(32);
			for (const p of pairs) {
				expect(tierOfClub(p.home) === 1 && tierOfClub(p.away) === 1).toBe(
					false,
				);
			}
			expect(
				pairs.filter(
					(p) => tierOfClub(p.home) === 1 || tierOfClub(p.away) === 1,
				),
			).toHaveLength(20);
		}
	});

	it("is deterministic for a seed and differs for another", () => {
		const clubs = round1(3);
		const draw = cupSeededDraw(clubs, tierOfClub, cupRng(3, 1, 101));
		expect(cupSeededDraw(clubs, tierOfClub, cupRng(3, 1, 101))).toEqual(draw);
		expect(cupSeededDraw(clubs, tierOfClub, cupRng(4, 1, 101))).not.toEqual(
			draw,
		);
		// Input order does not matter for the pots (same rng, same sorted result is not required),
		// but the result is a function of the rng stream and the input only.
		expect(cupSeededDraw(clubs, tierOfClub, createRng(9))).toEqual(
			cupSeededDraw(clubs, tierOfClub, createRng(9)),
		);
	});

	it("home comes from both pots across seeds", () => {
		const clubs = round1(1);
		const seededIds = new Set(
			[...clubs]
				.sort((a, b) => tierOfClub(a) - tierOfClub(b))
				.slice(0, 28)
				.filter((c) => tierOfClub(c) <= 2),
		);
		let seededHome = 0;
		let unseededHome = 0;
		for (const seed of seeds) {
			for (const p of cupSeededDraw(clubs, tierOfClub, createRng(seed))) {
				if (tierOfClub(p.home) === 4) unseededHome++;
				else if (tierOfClub(p.home) === 2 && seededIds.has(p.home))
					seededHome++;
			}
		}
		expect(seededHome).toBeGreaterThan(0);
		expect(unseededHome).toBeGreaterThan(0);
	});

	it("cupRoundDraw: pots up to CUP_SEEDED_ROUNDS, cupDraw from round 3", () => {
		expect(CUP_SEEDED_ROUNDS).toBe(2);
		const clubs = Array.from({ length: 32 }, (_, i) => 100 + i);
		for (const round of [3, 4, 7]) {
			expect(cupRoundDraw(round, clubs, tierOfClub, createRng(5))).toEqual(
				cupDraw(clubs, createRng(5)),
			);
		}
		for (const round of [1, 2]) {
			const entrants = round === 1 ? round1(2) : round2(2);
			expect(cupRoundDraw(round, entrants, tierOfClub, createRng(5))).toEqual(
				cupSeededDraw(entrants, tierOfClub, createRng(5)),
			);
		}
	});

	it("throws on odd count, duplicates and non-integer tiers", () => {
		expect(() => cupSeededDraw([1, 2, 3], () => 1, createRng(1))).toThrow();
		expect(() => cupSeededDraw([1, 1], () => 1, createRng(1))).toThrow();
		expect(() => cupSeededDraw([1, 2], () => 1.5, createRng(1))).toThrow();
		expect(() =>
			cupSeededDraw([1, 2], () => Number.NaN, createRng(1)),
		).toThrow();
	});
});
