/** Distance of the bubble from its label and from the edges of the window, px. */
const GAP = 6;
const EDGE = 8;

/**
 * Place of a hint in the window: centred above the label, under it when there is no room above,
 * and never over the left or right edge.
 */
export function hintPosition(
	label: { left: number; top: number; bottom: number; width: number },
	bubble: { width: number; height: number },
	viewportWidth: number,
): { left: number; top: number } {
	const centred = label.left + label.width / 2 - bubble.width / 2;
	const left = Math.max(
		EDGE,
		Math.min(centred, viewportWidth - bubble.width - EDGE),
	);
	const above = label.top - GAP - bubble.height;
	return { left, top: above >= EDGE ? above : label.bottom + GAP };
}
