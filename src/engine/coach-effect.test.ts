import { describe, expect, it } from "vitest";
import {
	applyRatingOffset,
	COACH_EFFECT,
	coachRatingOffset,
} from "./coach-effect";
import { seedPoints } from "./coach-points";

describe("coachRatingOffset", () => {
	const max = COACH_EFFECT.maxRating;

	it("0 punktow daje -maxRating", () => {
		for (const tier of [1, 2, 3, 4, 5]) {
			expect(coachRatingOffset({ points: 0, tier })).toBeCloseTo(-max, 12);
		}
	});

	it("punkty startowe mistrza daja +maxRating", () => {
		for (const tier of [1, 2, 3, 4, 5]) {
			const points = seedPoints({ tier, position: 1, clubs: 20 });
			expect(coachRatingOffset({ points, tier })).toBeCloseTo(max, 12);
		}
	});

	it("srodek tabeli okolo 0", () => {
		for (const [tier, clubs] of [
			[1, 20],
			[3, 24],
		] as const) {
			for (const position of [clubs / 2, clubs / 2 + 1]) {
				const points = seedPoints({ tier, position, clubs });
				expect(
					Math.abs(coachRatingOffset({ points, tier })),
				).toBeLessThanOrEqual(0.1 * max + 1e-9);
			}
		}
	});

	it("powyzej zakresu przyciete do +maxRating", () => {
		const champion = seedPoints({ tier: 2, position: 1, clubs: 24 });
		expect(coachRatingOffset({ points: 3 * champion, tier: 2 })).toBe(max);
		expect(coachRatingOffset({ points: -100, tier: 2 })).toBe(-max);
	});

	it("monotonicznie rosnie z punktami", () => {
		let prev = Number.NEGATIVE_INFINITY;
		for (let points = 0; points <= 5000; points += 250) {
			const o = coachRatingOffset({ points, tier: 1 });
			expect(o).toBeGreaterThanOrEqual(prev);
			prev = o;
		}
		expect(coachRatingOffset({ points: 1000, tier: 1 })).toBeLessThan(
			coachRatingOffset({ points: 2000, tier: 1 }),
		);
	});

	it("ten sam wynik wzgledny na poziomach 1 i 5", () => {
		for (const position of [1, 5, 13, 20]) {
			const at = (tier: number) =>
				coachRatingOffset({
					points: seedPoints({ tier, position, clubs: 20 }),
					tier,
				});
			expect(at(5)).toBeCloseTo(at(1), 12);
		}
	});

	it("nieznany poziom rzuca", () => {
		expect(() => coachRatingOffset({ points: 100, tier: 9 })).toThrow();
	});
});

describe("applyRatingOffset", () => {
	it("przesuwa atak i obrone o offset", () => {
		expect(applyRatingOffset({ attack: 60, defense: 55 }, 0.5)).toEqual({
			attack: 60.5,
			defense: 55.5,
		});
		expect(applyRatingOffset({ attack: 60, defense: 55 }, -1)).toEqual({
			attack: 59,
			defense: 54,
		});
	});
});
