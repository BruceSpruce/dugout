import { describe, expect, it } from "vitest";

import {
	FA_CUP_BYES,
	FA_CUP_ROUNDS,
	FA_CUP_TIER_SIZES,
	faCupDraw,
	faCupEntrants,
	faCupMatchKind,
	faCupRng,
	faCupRoundSize,
} from "./fa-cup";
import { cupRng, cupWinner } from "./league-cup";

/** Tier t has clubs t*100 + 1 .. t*100 + size, given in a scrambled order. */
const world = () =>
	new Map(
		Object.entries(FA_CUP_TIER_SIZES).map(([t, n]) => [
			Number(t),
			Array.from({ length: n }, (_, i) => Number(t) * 100 + n - i),
		]),
	);
const tierOfClub = (clubId: number) => Math.floor(clubId / 100);
const tiers = (clubs: readonly number[] = []) =>
	[1, 2, 3, 4, 5].map((t) => clubs.filter((c) => tierOfClub(c) === t).length);

/** A whole FA Cup with home winners only (winners = first club of each pair). */
const playCup = (gameId: number, seasonNo: number) => {
	const byTier = world();
	const rounds: number[][] = [];
	const draws: { home: number; away: number }[][] = [];
	let winners: number[] = [];
	for (let round = 1; round <= FA_CUP_ROUNDS; round++) {
		const entrants = faCupEntrants(
			round,
			byTier,
			winners,
			faCupRng(gameId, seasonNo, 0),
		);
		rounds.push(entrants);
		const pairs = faCupDraw(entrants, faCupRng(gameId, seasonNo, round));
		draws.push(pairs);
		winners = pairs.map((p) => cupWinner({ ...p, homeGoals: 1, awayGoals: 0 }));
	}
	return { rounds, draws, champion: winners };
};

describe("fa-cup (fa-cup p1)", () => {
	it("rozmiary rund: 32, 80, 40, 64, 32, 16, 8, 4, 2", () => {
		expect(FA_CUP_ROUNDS).toBe(9);
		expect(
			Array.from({ length: FA_CUP_ROUNDS }, (_, i) => faCupRoundSize(i + 1)),
		).toEqual([32, 80, 40, 64, 32, 16, 8, 4, 2]);
		expect(() => faCupRoundSize(0)).toThrow();
		expect(() => faCupRoundSize(10)).toThrow();
		expect(() => faCupRoundSize(1.5)).toThrow();
		const { rounds, champion } = playCup(1, 1);
		expect(rounds.map((r) => r.length)).toEqual([
			32, 80, 40, 64, 32, 16, 8, 4, 2,
		]);
		expect(champion).toHaveLength(1);
	});

	it("uczestnicy: Q = 32 z puli, R1 = ligi 3-4 + zwyciezcy Q + 16 wolnych losow, R3 = ligi 1-2", () => {
		const { rounds } = playCup(7, 2);
		const [q = [], r1 = [], r2 = [], r3 = []] = rounds;
		expect(tiers(q)).toEqual([0, 0, 0, 0, 32]);
		// R1: 48 clubs of tiers 3-4, 16 Q winners, 16 byes (pool clubs not in Q).
		expect(tiers(r1)).toEqual([0, 0, 24, 24, 32]);
		const byes = r1.filter((c) => tierOfClub(c) === 5 && !q.includes(c));
		expect(byes).toHaveLength(FA_CUP_BYES);
		expect(r1.filter((c) => q.includes(c))).toHaveLength(16);
		// Every pool club plays Q or has a bye, exactly once.
		expect(new Set([...q, ...byes]).size).toBe(48);
		// R2: only R1 winners; R3: 20 R2 winners + all 44 clubs of tiers 1-2.
		expect(r2.every((c) => r1.includes(c))).toBe(true);
		const newcomers = r3.filter((c) => !r2.includes(c));
		expect(tiers(newcomers)).toEqual([20, 24, 0, 0, 0]);
		expect(r3.length - newcomers.length).toBe(20);
		// Every club of tiers 1-4 and 32 + 16 of the pool enter exactly once.
		const entered = new Set([...q, ...byes, ...r1, ...newcomers]);
		expect(entered.size).toBe(92 + 48);
		for (const clubs of rounds) expect(new Set(clubs).size).toBe(clubs.length);
	});

	it("deterministyczne: ta sama gra i sezon = te same wolne losy i pary; inne = inne", () => {
		expect(playCup(3, 1)).toEqual(playCup(3, 1));
		expect(playCup(3, 1).draws).not.toEqual(playCup(3, 2).draws);
		expect(playCup(3, 1).rounds[0]).not.toEqual(playCup(4, 1).rounds[0]);
		// Own seed: the FA streams differ from the League Cup streams.
		expect(faCupRng(1, 1, 1)()).not.toBe(cupRng(1, 1, 1)());
	});

	it("losowanie otwarte: kazdy klub raz, pierwszy wylosowany u siebie", () => {
		const { rounds, draws } = playCup(5, 1);
		for (const [i, clubs] of rounds.entries()) {
			const pairs = draws[i] ?? [];
			expect(pairs).toHaveLength(clubs.length / 2);
			const drawn = pairs.flatMap((p) => [p.home, p.away]);
			expect([...drawn].sort()).toEqual([...clubs].sort());
		}
		// Open draw: some R3 pair has two tier-1/2 clubs or two lower clubs.
		const r3 = draws[3] ?? [];
		expect(
			r3.some((p) => tierOfClub(p.home) <= 2 === tierOfClub(p.away) <= 2),
		).toBe(true);
	});

	it("zle liczby klubow i obcy zwyciezcy rzucaja", () => {
		const byTier = world();
		const rng = () => faCupRng(1, 1, 0);
		const short = new Map(byTier);
		short.set(5, (byTier.get(5) ?? []).slice(1));
		expect(() => faCupEntrants(1, short, [], rng())).toThrow(/tier 5/);
		const q = faCupEntrants(1, byTier, [], rng());
		const qWinners = q.slice(0, 16);
		expect(() => faCupEntrants(2, byTier, qWinners.slice(1), rng())).toThrow(
			/winners/,
		);
		// A bye is not a Q winner.
		const bye = (byTier.get(5) ?? []).find((c) => !q.includes(c)) ?? 0;
		expect(() =>
			faCupEntrants(2, byTier, [...qWinners.slice(1), bye], rng()),
		).toThrow(/qualifying/);
		const r1 = faCupEntrants(2, byTier, qWinners, rng());
		const r2 = r1.slice(0, 40);
		const r3Winners = r2.slice(0, 20);
		expect(faCupEntrants(4, byTier, r3Winners, rng())).toHaveLength(64);
		const tier1 = byTier.get(1)?.[0] ?? 0;
		expect(() =>
			faCupEntrants(4, byTier, [...r3Winners.slice(1), tier1], rng()),
		).toThrow(/enter only/);
		expect(() => faCupEntrants(5, byTier, r3Winners, rng())).toThrow(/winners/);
		expect(() => faCupDraw([1, 2, 3], faCupRng(1, 1, 1))).toThrow();
	});

	it("rodzaj meczu: dogrywka w kazdej rundzie, polfinal i final na neutralnym", () => {
		for (let round = 1; round <= 7; round++) {
			expect(faCupMatchKind(round)).toEqual({ countYellows: false });
		}
		for (const round of [8, 9]) {
			expect(faCupMatchKind(round)).toEqual({
				neutral: true,
				countYellows: false,
			});
		}
		expect(() => faCupMatchKind(10)).toThrow();
	});
});
