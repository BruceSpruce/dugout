// Strength offset per career tier: player attributes are percentiles within one competition, so a
// squad is shifted down by the offset of the level its attributes were computed in. The game and
// every calibration / report path go through computeTierAttributes, so they measure one model.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import {
	computeAttributes,
	type PlayerAttributes,
	type PlayerInput,
} from "./attributes";

/** Career tier of a squad's source competition: leagues 1-4, then the pool groups (5). */
export type Tier = 1 | 2 | 3 | 4 | 5;

/**
 * Points taken off overall, attack and defense per source tier; tier 1 is the reference.
 *
 * Tuned 2026-11-28 with `calibration:report -- --promotion --source api --seasons 200 --seed 1`
 * (season 2024), with the soft floor below. Promoted clubs relegated again, target 25-35%:
 * 1↔2 32.8% (offset 0 gave 0.7%), 2↔3 25.2% (0.0%), 3↔4 27.9% (7.8%), 4↔5 27.3% (0.0%);
 * seeds 2 and 3 stay inside the target, as do 1000 seasons of seed 1 (32.7/27.0/28.4/28.6%).
 * Leagues 39-42 without promoted clubs keep passing their calibration gates (no refit).
 */
export const TIER_STRENGTH_OFFSET: Record<Tier, number> = {
	1: 0,
	2: 8,
	3: 21,
	4: 26,
	5: 39,
};

/**
 * Below this value the offset no longer subtracts: the rest of the scale is squeezed into
 * 0..floor. A hard clamp at 0 left 36-51% of the players of tiers 3-5 with overall 0.
 */
export const TIER_SOFT_FLOOR = 15;

/**
 * `x - offset` while that stays at or above the floor; lower values map linearly from
 * 0..offset+floor to 0..floor (continuous, order kept up to rounding, never below 0).
 */
function lowered(x: number, offset: number): number {
	if (offset === 0 || x - offset >= TIER_SOFT_FLOOR) return x - offset;
	return Math.round((x * TIER_SOFT_FLOOR) / (offset + TIER_SOFT_FLOOR));
}

/**
 * Copies of the players with overall, attack and defense lowered by the offset of `sourceTier`
 * (soft floor, never below 0); creativity, goalkeeping and discipline stay.
 */
export function applyTierOffset(
	players: PlayerAttributes[],
	sourceTier: Tier,
	offsets: Record<Tier, number> = TIER_STRENGTH_OFFSET,
): PlayerAttributes[] {
	const offset = offsets[sourceTier];
	return players.map((p) => ({
		...p,
		overall: lowered(p.overall, offset),
		attack: lowered(p.attack, offset),
		defense: lowered(p.defense, offset),
	}));
}

/** Attributes of one competition's players on the career-wide scale: the single entry point. */
export function computeTierAttributes(
	players: PlayerInput[],
	tier: Tier,
	offsets: Record<Tier, number> = TIER_STRENGTH_OFFSET,
): PlayerAttributes[] {
	return applyTierOffset(computeAttributes(players), tier, offsets);
}
