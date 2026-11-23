import { describe, expect, it } from "vitest";

import { doubleRoundRobin } from "./schedule";

const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const key = (h: number, a: number) => `${h}-${a}`;

describe("doubleRoundRobin", () => {
	it.each([2, 4, 6, 20, 24])("n=%i: rounds, pairs and mirror", (n) => {
		const s = doubleRoundRobin(ids(n), 7);
		expect(s).toHaveLength(n * (n - 1));
		for (let r = 1; r <= 2 * (n - 1); r++) {
			const inRound = s.filter((m) => m.round === r);
			expect(inRound).toHaveLength(n / 2);
			const clubs = inRound.flatMap((m) => [m.homeClubId, m.awayClubId]);
			expect(new Set(clubs).size).toBe(n);
		}
		// every ordered pair exactly once
		const set = new Set(s.map((m) => key(m.homeClubId, m.awayClubId)));
		expect(set.size).toBe(n * (n - 1));
		// the first half holds one leg of each pair, the second half the mirrored leg
		const roundOf = new Map(
			s.map((m) => [key(m.homeClubId, m.awayClubId), m.round]),
		);
		for (const m of s) {
			const mirror = roundOf.get(key(m.awayClubId, m.homeClubId));
			expect(mirror).toBeDefined();
			expect(m.round <= n - 1).not.toBe((mirror as number) <= n - 1);
		}
	});

	it("no club has more than 2 home or 2 away matches in a row", () => {
		for (const n of [4, 20, 24]) {
			for (const seed of [1, 2, 3, 99]) {
				const s = doubleRoundRobin(ids(n), seed);
				for (const id of ids(n)) {
					let run = 0;
					let last: boolean | null = null;
					for (let r = 1; r <= 2 * (n - 1); r++) {
						const m = s.find(
							(x) =>
								x.round === r && (x.homeClubId === id || x.awayClubId === id),
						);
						const home = m?.homeClubId === id;
						run = home === last ? run + 1 : 1;
						last = home;
						expect(run).toBeLessThanOrEqual(2);
					}
				}
			}
		}
	});

	it("is deterministic per seed and differs between seeds", () => {
		expect(doubleRoundRobin(ids(24), 5)).toEqual(doubleRoundRobin(ids(24), 5));
		expect(doubleRoundRobin(ids(24), 5)).not.toEqual(
			doubleRoundRobin(ids(24), 6),
		);
	});

	it("throws for an odd number of clubs", () => {
		expect(() => doubleRoundRobin(ids(5), 1)).toThrow();
	});
});
