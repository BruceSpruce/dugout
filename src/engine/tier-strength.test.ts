import { describe, expect, it } from "vitest";
import { computeAttributes, type PlayerAttributes } from "./attributes";
import {
	applyTierOffset,
	computeTierAttributes,
	TIER_SOFT_FLOOR,
	TIER_STRENGTH_OFFSET,
	type Tier,
} from "./tier-strength";

const TIERS: Tier[] = [1, 2, 3, 4, 5];

const player = (playerId: number, value: number): PlayerAttributes => ({
	playerId,
	name: `Player ${playerId}`,
	clubId: 1,
	position: "Midfielder",
	minutes: 900,
	attack: value,
	creativity: value,
	defense: value,
	goalkeeping: value,
	discipline: value,
	overall: value,
});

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

describe("applyTierOffset", () => {
	it("lowers overall, attack and defense only", () => {
		const input = [player(1, 80)];
		const [p] = applyTierOffset(input, 3);
		const low = 80 - TIER_STRENGTH_OFFSET[3];
		expect(p).toEqual({
			...player(1, 80),
			overall: low,
			attack: low,
			defense: low,
		});
		expect(input).toEqual([player(1, 80)]);
	});

	it("returns the same values for tier 1", () => {
		expect(applyTierOffset([player(1, 80)], 1)).toEqual([player(1, 80)]);
	});

	const offsets: Record<Tier, number> = { 1: 0, 2: 10, 3: 20, 4: 30, 5: 45 };
	const lowered = (value: number, tier: Tier) =>
		applyTierOffset([player(1, value)], tier, offsets)[0];

	it("subtracts the offset down to the soft floor", () => {
		// Tier 5, offset 45: 60 is exactly on the floor.
		expect(lowered(61, 5)?.overall).toBe(16);
		expect(lowered(60, 5)?.overall).toBe(TIER_SOFT_FLOOR);
	});

	it("squeezes the values under the floor into 0..floor", () => {
		for (const [value, expected] of [
			[59, 15],
			[40, 10],
			[20, 5],
			[4, 1],
			[0, 0],
		] as const) {
			const p = lowered(value, 5);
			expect(p?.overall).toBe(expected);
			expect(p?.attack).toBe(expected);
			expect(p?.defense).toBe(expected);
		}
	});

	it("keeps the order and the 0..100 range on the whole scale", () => {
		for (const tier of TIERS) {
			const values = Array.from(
				{ length: 101 },
				(_, x) => lowered(x, tier)?.overall ?? -1,
			);
			expect(values[0]).toBe(0);
			expect(values).toEqual([...values].sort((a, b) => a - b));
			expect(values[100]).toBe(100 - offsets[tier]);
		}
	});

	it("does not touch low values of tier 1", () => {
		expect(lowered(3, 1)?.overall).toBe(3);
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

	it("is computeAttributes followed by applyTierOffset", () => {
		for (const tier of TIERS) {
			expect(computeTierAttributes(input, tier)).toEqual(
				applyTierOffset(computeAttributes(input), tier),
			);
		}
	});
});
