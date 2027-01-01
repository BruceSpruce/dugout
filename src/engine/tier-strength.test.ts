import { describe, expect, it } from "vitest";
import { leaguePercentiles } from "./attributes";
import {
	computeTierAttributes,
	TIER_SOFT_FLOOR,
	TIER_STRENGTH_OFFSET,
	type Tier,
	toScale,
} from "./tier-strength";

const TIERS: Tier[] = [1, 2, 3, 4, 5];

describe("TIER_STRENGTH_OFFSET", () => {
	it("leaves tier 1 unchanged", () => {
		expect(TIER_STRENGTH_OFFSET[1]).toBe(0);
	});

	it("grows with every level down, in whole points", () => {
		for (const tier of TIERS.slice(1)) {
			expect(TIER_STRENGTH_OFFSET[tier]).toBeGreaterThan(
				TIER_STRENGTH_OFFSET[(tier - 1) as Tier],
			);
			expect(Number.isInteger(TIER_STRENGTH_OFFSET[tier])).toBe(true);
		}
	});
});

describe("toScale", () => {
	it("maps percentiles 0-100 linearly to 1-99.9 with one decimal", () => {
		expect(toScale(0)).toBe(1);
		expect(toScale(100)).toBe(99.9);
		expect(toScale(25)).toBe(25.7);
		expect(toScale(33.33)).toBe(34);
	});
});

describe("computeTierAttributes", () => {
	const input = Array.from({ length: 12 }, (_, i) => ({
		playerId: i + 1,
		name: `Player ${i + 1}`,
		clubId: 1,
		position: "Attacker" as const,
		minutes: 900 + i * 100,
		ratingMinutes: 6 + i * 0.1,
		clubPlayedMinutes: 38 * 90,
		heightCm: 175 + i,
		counters: {
			goals: i,
			penaltyScored: 0,
			shotsTotal: i * 4,
			shotsOn: i * 2,
			assists: i,
			passesKey: i,
			passesTotal: 100 + i,
			dribblesSuccess: i,
			tackles: i,
			interceptions: i,
			blocks: i,
			duels: 100,
			duelsWon: 40 + i,
			dribblesPast: 1,
			saves: 0,
			goalsConceded: 0,
			penaltySaved: 0,
			foulsCommitted: 1,
			yellowCards: 0,
			yellowRedCards: 0,
			redCards: 0,
		},
	}));

	const pct = leaguePercentiles(input);
	const SKILLS = [
		"finishing",
		"shooting",
		"passing",
		"keyPassing",
		"dribbling",
		"tackling",
		"interceptions",
		"duels",
		"marking",
		"shotStopping",
		"class",
	] as const;
	const offsets: Record<Tier, number> = { 1: 0, 2: 10, 3: 20, 4: 30, 5: 45 };

	it("tier 1 is the league percentile on the 1-99.9 scale", () => {
		for (const [i, r] of computeTierAttributes(input, 1).entries()) {
			for (const id of SKILLS) {
				expect(r.values[id]).toBe(toScale(pct[i]?.[id] ?? Number.NaN));
			}
			expect(r.values.discipline).toBe(toScale(pct[i]?.discipline ?? 0));
		}
	});

	it("subtracts the offset down to the soft floor, squeezes values under it into 0..floor", () => {
		for (const tier of TIERS) {
			const offset = offsets[tier];
			for (const [i, r] of computeTierAttributes(
				input,
				tier,
				0,
				offsets,
			).entries()) {
				for (const id of SKILLS) {
					const x = pct[i]?.[id] ?? Number.NaN;
					const lowered =
						offset === 0 || x - offset >= TIER_SOFT_FLOOR
							? x - offset
							: (x * TIER_SOFT_FLOOR) / (offset + TIER_SOFT_FLOOR);
					expect(lowered).toBeGreaterThanOrEqual(0);
					expect(r.values[id]).toBe(toScale(lowered));
				}
			}
		}
	});

	it("keeps the order of every shifted attribute and never leaves the scale", () => {
		const t1 = computeTierAttributes(input, 1, 0, offsets);
		for (const tier of TIERS) {
			const t = computeTierAttributes(input, tier, 0, offsets);
			for (const id of SKILLS) {
				const order = t1
					.map((r, i) => ({ a: r.values[id], b: t[i]?.values[id] ?? -1 }))
					.sort((x, y) => x.a - y.a);
				for (const [k, o] of order.entries()) {
					expect(o.b).toBeGreaterThanOrEqual(1);
					expect(o.b).toBeLessThanOrEqual(o.a);
					if (k > 0) {
						expect(o.b).toBeGreaterThanOrEqual(order[k - 1]?.b ?? 0);
					}
				}
			}
		}
	});

	it("adds the league's own offset to the offset of the tier, none by default", () => {
		for (const tier of TIERS) {
			expect(computeTierAttributes(input, tier, 0)).toEqual(
				computeTierAttributes(input, tier),
			);
			expect(computeTierAttributes(input, tier, 7)).toEqual(
				computeTierAttributes(input, tier, 0, {
					...TIER_STRENGTH_OFFSET,
					[tier]: TIER_STRENGTH_OFFSET[tier] + 7,
				}),
			);
		}
		expect(computeTierAttributes(input, 1, 7)).not.toEqual(
			computeTierAttributes(input, 1),
		);
	});

	it("does not shift discipline or injury proneness", () => {
		const t1 = computeTierAttributes(input, 1);
		for (const tier of TIERS) {
			for (const [i, r] of computeTierAttributes(input, tier).entries()) {
				expect(r.values.discipline).toBe(t1[i]?.values.discipline);
				expect(r.values.injuryProneness).toBe(t1[i]?.values.injuryProneness);
			}
		}
	});
});
