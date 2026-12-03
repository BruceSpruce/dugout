// Flashscore-style colours of the match ratings and the paired bars of the statistics tab. Pure
// module.

/** The highest rating among `ratings` (nulls skipped); null when none is set. */
export function bestRating(ratings: (number | null)[]): number | null {
	let best: number | null = null;
	for (const r of ratings) {
		if (r !== null && (best === null || r > best)) best = r;
	}
	return best;
}

/**
 * Widths (0-100) of the two bars of a statistic: each side's share of the sum; both 0 when the sum
 * is 0.
 */
export function barShares(
	home: number,
	away: number,
): { home: number; away: number } {
	const total = home + away;
	if (total <= 0) return { home: 0, away: 0 };
	const h = Math.round((100 * home) / total);
	return { home: h, away: 100 - h };
}
