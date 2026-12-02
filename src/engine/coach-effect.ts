// Coach effect on team strength (PRD FR-030, S-06): the coach's points, relative to the points
// scale of his club's tier, shift the attack and defense ratings of his team in every match.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import { COACH_POINTS, matchWeight } from "./coach-points";
import type { Ratings } from "./match";

/**
 * Size of the coach effect.
 * - maxRating: largest shift of attack and defense (rating points), reached by a coach with the
 *   start points of a tier champion (seedPoints position 1) or more; a coach with 0 points gets
 *   -maxRating.
 *
 * Measured 2026-12-02 with `calibration:report -- --league <id> --season 2024 --coach-effect
 * --seasons 100 --seed 1` (api squads, offsets from the career start points): 39, 40, 41 and 42
 * pass every gate at maxRating 1 (also at 0.5 and 0.25). Largest change vs. no effect: points
 * std +1.0 (PL 18.0 -> 19.0), +0.7, +1.5 (L1 18.5 -> 20.0), +0.6 (L2 11.7 -> 12.3), gate +-3.
 */
export const COACH_EFFECT = {
	maxRating: 1,
};

/**
 * Rating shift of a coach: maxRating x clamp(2q - 1, -1, 1) with q = points / (seedScale x
 * matchWeight(tier)), so the start points of an AI coach (seedPoints) map onto (-1, 1] by table
 * position. Throws on an unknown tier (like matchWeight).
 */
export function coachRatingOffset(input: {
	points: number;
	tier: number;
}): number {
	const q = input.points / (COACH_POINTS.seedScale * matchWeight(input.tier));
	return COACH_EFFECT.maxRating * Math.min(1, Math.max(-1, 2 * q - 1));
}

/** Ratings shifted by `offset` (attack and defense alike). */
export function applyRatingOffset(r: Ratings, offset: number): Ratings {
	return { attack: r.attack + offset, defense: r.defense + offset };
}
