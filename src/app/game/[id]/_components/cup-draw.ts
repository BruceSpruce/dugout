// The live cup draw: how many balls are out after a time, and the key under which a watched
// draw is remembered. Pure, no React.

import type { CupId } from "~/engine/world-calendar";

/** One ball every 0.7 s. */
export const BALL_MS = 700;

/** Balls drawn after `elapsedMs`: a pair is the home ball and then the away ball (0..2·pairs). */
export function revealedBalls(
	elapsedMs: number,
	pairs: number,
	ballMs: number = BALL_MS,
): number {
	const total = Math.max(0, pairs) * 2;
	if (!(elapsedMs > 0) || !(ballMs > 0)) return 0;
	// Every ball appears at the end of its interval: nothing at the start, all after the last one.
	return Math.min(total, Math.floor(elapsedMs / ballMs));
}

/** localStorage key of a draw the player has already watched (per game, season, cup and round). */
export function cupDrawSeenKey(
	gameId: number,
	seasonNo: number,
	cup: CupId,
	round: number,
): string {
	return `dugout:cupDraw:${gameId}:${seasonNo}:${cup}:${round}`;
}
