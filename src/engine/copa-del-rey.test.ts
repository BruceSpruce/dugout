import { describe, expect, it } from "vitest";

import {
	COPA_BYES,
	COPA_CLUBS,
	COPA_DEL_REY_ROUNDS,
	type CopaClub,
	copaDraw,
	copaEntrants,
	copaIsSeeded,
	copaLegOf,
	copaMatchKind,
	copaOrder,
	copaRng,
	copaRoundSize,
} from "./copa-del-rey";
import { secondLegPairs } from "./cups";
import { type CupPair, cupWinner } from "./league-cup";

/** Clubs of tier t: t*1000 + place, best first; `sizes` = first teams per tier. */
const world = (sizes: [number, number, number, number]) =>
	new Map(
		sizes.map((n, i) => [
			i + 1,
			Array.from({ length: n }, (_, k) => (i + 1) * 1000 + k + 1),
		]),
	);
/** 172 clubs of the leagues without 27 reserve teams, some of them in tier 2. */
const FIRST_TEAMS = world([20, 20, 33, 72]);
const tierOf = (club: number) => Math.floor(club / 1000);

/** A whole cup; the home club wins, in the semi-final the one at home first. */
const playCup = (byTier: Map<number, number[]>, gameId = 7, seasonNo = 2) => {
	const rounds: CupPair[][] = [];
	let winners: number[] = [];
	for (let round = 1; round <= COPA_DEL_REY_ROUNDS; round++) {
		const pairs =
			copaLegOf(round) === 2
				? secondLegPairs(rounds.at(-1) ?? [])
				: copaDraw(
						round,
						copaEntrants(round, byTier, winners),
						tierOf,
						copaRng(gameId, seasonNo, round),
					);
		rounds.push(pairs);
		if (copaLegOf(round) === 1) continue;
		winners = pairs.map((p) => cupWinner({ ...p, homeGoals: 1, awayGoals: 0 }));
	}
	return rounds;
};
const clubsOf = (pairs: CupPair[] = []) =>
	pairs.flatMap((p) => [p.home, p.away]);

describe("copa-del-rey entrants", () => {
	it.each([
		["without reserve teams in the leagues", world([20, 22, 40, 90])],
		["with 27 reserve teams left out", FIRST_TEAMS],
	])("126 clubs %s: 20, 112, 56, 32, 16, 8, 4, 4, 2", (_name, byTier) => {
		const rounds = playCup(byTier);
		expect(rounds.map((r) => clubsOf(r).length)).toEqual([
			20, 112, 56, 32, 16, 8, 4, 4, 2,
		]);
		expect(rounds.map((_, i) => copaRoundSize(i + 1))).toEqual([
			20, 112, 56, 32, 16, 8, 4, 4, 2,
		]);
		const field = [...byTier.values()].flat().slice(0, COPA_CLUBS);
		expect(new Set(rounds.flatMap(clubsOf))).toEqual(new Set(field));
		// The last 20 of the field open the cup, the four best join in round 4.
		expect(new Set(clubsOf(rounds[0]))).toEqual(new Set(field.slice(-20)));
		const byes = [1001, 1002, 1003, 1004];
		expect(byes).toHaveLength(COPA_BYES);
		for (const early of rounds.slice(0, 3)) {
			expect(clubsOf(early).some((c) => byes.includes(c))).toBe(false);
		}
		expect(clubsOf(rounds[3])).toEqual(expect.arrayContaining(byes));
		for (const c of field.slice(4, -20)) {
			expect(clubsOf(rounds[1])).toContain(c);
		}
	});

	it("throws for a field, winners or a round that do not fit", () => {
		expect(() => copaEntrants(1, world([19, 22, 40, 90]), [])).toThrow(
			/tier 1/,
		);
		expect(() => copaEntrants(1, world([20, 22, 40, 30]), [])).toThrow(/126/);
		const [r1 = []] = playCup(FIRST_TEAMS);
		const winners = r1.map((p) => p.home);
		expect(() => copaEntrants(2, FIRST_TEAMS, winners.slice(1))).toThrow();
		// A club that did not play round 1.
		expect(() =>
			copaEntrants(2, FIRST_TEAMS, [2001, ...winners.slice(1)]),
		).toThrow(/did not play/);
		expect(() => copaEntrants(5, FIRST_TEAMS, [1, 1])).toThrow();
		expect(() => copaEntrants(8, FIRST_TEAMS, [])).toThrow(/second leg/);
		expect(() => copaRoundSize(10)).toThrow();
		expect(() => copaRoundSize(0)).toThrow();
	});
});

describe("copaOrder", () => {
	const club = (
		clubId: number,
		tier: number,
		previous: CopaClub["previous"],
		reserve = false,
	): CopaClub => ({ clubId, tier, reserve, previous });

	it("tier of this season, then tier, place, points, goals of the season before, id; no reserve teams", () => {
		const place = (points: number, goalDiff: number, goalsFor: number) => ({
			tier: 4,
			position: 3,
			points,
			goalDiff,
			goalsFor,
		});
		const order = copaOrder([
			club(1, 4, { tier: 5, position: 1, points: 90 }),
			club(2, 4, place(60, 5, 40)),
			club(3, 4, place(60, 5, 41)),
			club(4, 4, place(60, 9, 10)),
			club(5, 4, place(61, 0, 10)),
			club(6, 4, { tier: 3, position: 18 }),
			club(7, 4, place(60, 5, 40)),
			club(8, 3, { tier: 4, position: 1 }),
			club(9, 3, { tier: 2, position: 20 }, true),
		]);
		expect(order.get(3)).toEqual([8]);
		// The relegated club first, the one from the pool last.
		expect(order.get(4)).toEqual([6, 5, 4, 3, 2, 7, 1]);
	});
});

describe("copa-del-rey draw", () => {
	it("rounds 2-5: the highest league against the lowest; the lower league at home up to round 6", () => {
		for (let gameId = 1; gameId <= 20; gameId++) {
			const rounds = playCup(FIRST_TEAMS, gameId);
			rounds.slice(0, 6).forEach((pairs) => {
				for (const p of pairs) {
					expect(tierOf(p.home)).toBeGreaterThanOrEqual(tierOf(p.away));
				}
			});
			for (const round of [2, 3, 4, 5]) {
				expect(copaIsSeeded(round)).toBe(true);
				const pairs = rounds[round - 1] ?? [];
				const seeded = pairs.map((p) => tierOf(p.away));
				const others = pairs.map((p) => tierOf(p.home));
				expect(Math.max(...seeded)).toBeLessThanOrEqual(Math.min(...others));
			}
		}
		for (const round of [1, 6, 7, 8, 9])
			expect(copaIsSeeded(round)).toBe(false);
	});

	it("nobody plays twice in a round; the same game and season give the same draw", () => {
		const rounds = playCup(FIRST_TEAMS);
		for (const pairs of rounds) {
			expect(new Set(clubsOf(pairs)).size).toBe(clubsOf(pairs).length);
		}
		expect(playCup(FIRST_TEAMS)).toEqual(rounds);
		expect(playCup(FIRST_TEAMS, 8)[0]).not.toEqual(rounds[0]);
		expect(playCup(FIRST_TEAMS, 7, 3)[0]).not.toEqual(rounds[0]);
	});

	it("the second leg has no draw: the pairs of the first one with the home side swapped", () => {
		const rounds = playCup(FIRST_TEAMS);
		expect(rounds[7]).toEqual(
			rounds[6]?.map((p) => ({ home: p.away, away: p.home })),
		);
		expect(() => copaDraw(8, [1, 2, 3, 4], tierOf, copaRng(1, 1, 8))).toThrow();
	});
});

describe("copa-del-rey matches", () => {
	it("extra time and penalties but in the first leg; a neutral final; yellow cards never count", () => {
		for (const round of [1, 2, 3, 4, 5, 6, 8]) {
			expect(copaMatchKind(round)).toEqual({ countYellows: false });
		}
		expect(copaMatchKind(7)).toEqual({ decides: false, countYellows: false });
		expect(copaMatchKind(9)).toEqual({ neutral: true, countYellows: false });
	});

	it("cupWinner of a second leg: both legs together, then the shootout", () => {
		const leg = { home: 1, away: 2, homeGoals: 1, awayGoals: 2 };
		// Lost at home, through on aggregate.
		expect(cupWinner({ ...leg, firstLeg: { home: 2, away: 0 } })).toBe(1);
		expect(cupWinner({ ...leg, firstLeg: { home: 0, away: 0 } })).toBe(2);
		// Level on aggregate: no away goals rule.
		const level = { ...leg, firstLeg: { home: 1, away: 0 } };
		expect(cupWinner({ ...level, penalties: { home: 4, away: 3 } })).toBe(1);
		expect(cupWinner({ ...level, penalties: { home: 2, away: 3 } })).toBe(2);
		expect(() => cupWinner(level)).toThrow();
	});
});
