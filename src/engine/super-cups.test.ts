import { describe, expect, it } from "vitest";

import { CUP_RULES } from "./cups";
import {
	communityShieldPair,
	superCupNextRound,
	supercopaPairs,
} from "./super-cups";
import {
	CALENDAR,
	COMMUNITY_SHIELD_ID,
	CUP_COUNTRY,
	SUPERCOPA_ID,
} from "./world-calendar";

/** Champion 1, runner-up 2, ... */
const table = [1, 2, 3, 4, 5, 6];
const final = (winner: number, runnerUp: number) => ({ winner, runnerUp });

describe("communityShieldPair", () => {
	it("champion against the cup winner, of any league", () => {
		expect(communityShieldPair({ table, cupWinner: 5 })).toEqual([
			{ home: 1, away: 5 },
		]);
		expect(communityShieldPair({ table, cupWinner: 2 })).toEqual([
			{ home: 1, away: 2 },
		]);
		expect(communityShieldPair({ table, cupWinner: 77 })).toEqual([
			{ home: 1, away: 77 },
		]);
	});

	it("the runner-up after a double and without a final", () => {
		const second = [{ home: 1, away: 2 }];
		expect(communityShieldPair({ table, cupWinner: 1 })).toEqual(second);
		expect(communityShieldPair({ table, cupWinner: null })).toEqual(second);
	});

	it("throws without two clubs in the table or with one club twice", () => {
		expect(() => communityShieldPair({ table: [], cupWinner: 5 })).toThrow();
		expect(() => communityShieldPair({ table: [1], cupWinner: 1 })).toThrow();
		expect(() =>
			communityShieldPair({ table: [1, 1], cupWinner: null }),
		).toThrow(/twice/);
	});
});

describe("supercopaPairs", () => {
	/** [champion's rival, runner-up's rival] */
	const rivals = (cupFinal: { winner: number; runnerUp: number } | null) => {
		const pairs = supercopaPairs({ table, cupFinal });
		expect(pairs.map((p) => p.home)).toEqual([1, 2]);
		expect(new Set(pairs.flatMap((p) => [p.home, p.away])).size).toBe(4);
		return pairs.map((p) => p.away);
	};

	it("champion - cup finalist, runner-up - cup winner", () => {
		expect(rivals(final(5, 6))).toEqual([6, 5]);
	});

	it("a double: the third club takes the winner's place", () => {
		expect(rivals(final(1, 5))).toEqual([5, 3]);
	});

	it("a double and the finalist third: he keeps his place, the fourth comes in", () => {
		expect(rivals(final(1, 3))).toEqual([3, 4]);
	});

	it("the finalist is champion or runner-up: the best free club takes his place", () => {
		expect(rivals(final(5, 2))).toEqual([3, 5]);
		expect(rivals(final(3, 1))).toEqual([4, 3]);
	});

	it("both finalists in the top two: the third for the winner, the fourth for the finalist", () => {
		expect(rivals(final(1, 2))).toEqual([4, 3]);
		expect(rivals(final(2, 1))).toEqual([4, 3]);
	});

	it("no final: as if the top two had covered it", () => {
		expect(rivals(null)).toEqual([4, 3]);
	});

	it("cup finalists from lower leagues", () => {
		expect(rivals(final(77, 88))).toEqual([88, 77]);
		expect(rivals(final(77, 2))).toEqual([3, 77]);
	});

	it("throws for a table too short or a club twice", () => {
		expect(() =>
			supercopaPairs({ table: [1, 2, 3], cupFinal: null }),
		).toThrow();
		expect(() => supercopaPairs({ table, cupFinal: final(5, 5) })).toThrow(
			/twice/,
		);
	});
});

describe("superCupNextRound", () => {
	it("pairs the winners in the order of their matches", () => {
		expect(superCupNextRound([4, 2])).toEqual([{ home: 4, away: 2 }]);
		for (const bad of [[], [1], [3, 3]]) {
			expect(() => superCupNextRound(bad)).toThrow();
		}
	});
});

describe("CUP_RULES of the super cups", () => {
	const shield = CUP_RULES[COMMUNITY_SHIELD_ID];
	const supercopa = CUP_RULES[SUPERCOPA_ID];

	it("rounds, sizes and countries", () => {
		expect([shield.rounds, supercopa.rounds]).toEqual([1, 2]);
		expect(shield.roundSize(1)).toBe(2);
		expect([1, 2].map(supercopa.roundSize)).toEqual([4, 2]);
		for (const rules of [shield, supercopa]) {
			expect(rules.rounds).toBe(CALENDAR.cupRounds(rules.id));
			expect(rules.country).toBe(CUP_COUNTRY[rules.id]);
			expect(() => rules.roundSize(rules.rounds + 1)).toThrow();
			expect(() => rules.kind(0)).toThrow();
		}
	});

	it("neutral, no yellow cards; penalties at once in the Shield, extra time in the Supercopa", () => {
		expect(shield.kind(1)).toEqual({
			neutral: true,
			extraTime: false,
			countYellows: false,
		});
		for (const round of [1, 2]) {
			expect(supercopa.kind(round)).toEqual({
				neutral: true,
				countYellows: false,
			});
		}
	});

	it("only they are super cups; they have no draw", () => {
		const ids = Object.values(CUP_RULES)
			.filter((r) => r.superCup)
			.map((r) => r.id);
		expect(ids).toEqual([COMMUNITY_SHIELD_ID, SUPERCOPA_ID]);
		for (const rules of Object.values(CUP_RULES)) {
			for (let round = 1; round <= rules.rounds; round++) {
				expect(rules.isDrawn(round)).toBe(
					!rules.superCup && rules.legOf(round) !== 2,
				);
			}
		}
		expect(() =>
			shield.draw(
				1,
				[1, 2],
				() => 1,
				() => 0,
			),
		).toThrow(/no draw/);
		expect(() => supercopa.entrants(1, new Map(), [], () => 0)).toThrow(
			/no draw/,
		);
	});
});
