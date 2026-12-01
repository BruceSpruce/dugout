// Attributes without data: deterministic draws around an anchor, seeded by (playerId, attribute id),
// and heading from height within the position.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { AttributeId, Position } from "./attributes";
import { drawHeight, HEIGHT_MODEL } from "./height";
import { createRng, gaussian, hashString } from "./rng";

/** Spread of a drawn attribute around its anchor, in scale points. */
export const DRAW_SD = 8;

/** Bounds of the career-wide attribute scale. */
export const SCALE_MIN = 1;
export const SCALE_MAX = 99.9;

/** Heading percentile: 50 + this x z-score of height within the position, before the noise. */
export const HEADING_Z_WEIGHT = 15;

const clip = (x: number, lo: number, hi: number) =>
	Math.min(hi, Math.max(lo, x));

/** Standard normal draw of one player's attribute; the same pair always gives the same value. */
function noise(playerId: number, id: AttributeId): number {
	return gaussian(createRng(hashString(`attr|${playerId}|${id}`)));
}

/** Anchor + N(0, DRAW_SD), clipped to the scale (not rounded). */
export function drawAround(
	playerId: number,
	id: AttributeId,
	anchor: number,
): number {
	return clip(anchor + DRAW_SD * noise(playerId, id), SCALE_MIN, SCALE_MAX);
}

/**
 * Heading as a percentile 0-100 before the tier offset: 50 + 15 z of the height within the
 * position (clipped 0-100) plus noise (sd DRAW_SD), clipped 0-100. A missing height is drawn
 * from HEIGHT_MODEL with the player id as seed.
 */
export function headingPercentile(
	playerId: number,
	position: Position,
	heightCm: number | null,
): number {
	const m = HEIGHT_MODEL[position];
	const cm = heightCm ?? drawHeight(position, String(playerId));
	const base = clip(50 + (HEADING_Z_WEIGHT * (cm - m.mean)) / m.sd, 0, 100);
	return clip(base + DRAW_SD * noise(playerId, "heading"), 0, 100);
}
