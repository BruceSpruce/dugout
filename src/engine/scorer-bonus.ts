// Season-end ranking points for a coach's players in the top 5 scorers (GitHub #40).
// A scorers list gives places 1-5 the points in SCORER_BONUS.places; players tied on a rank r
// (group of k) occupy places r..r+k-1, the points of those places that are <= 5 are pooled and
// split equally among the k players. Rank > 5 gets nothing. The result is weighted by the tier of
// the list (league list by its tier, League Cup list by tier 1; the caller passes the tier).
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import { matchWeight } from "./coach-points";

export const SCORER_BONUS = { places: [50, 40, 30, 20, 10] } as const;

export type ScorerRow = { playerId: number; clubId: number; rank: number };
export type ScorerAward = { playerId: number; clubId: number; points: number };

/**
 * Points per player for a scorers ranking (competition ranks 1, 1, 3, ...), multiplied by
 * `matchWeight(tier)`. Only players with points > 0 are returned.
 */
export function scorerAwards(
	rows: readonly ScorerRow[],
	tier: number,
): ScorerAward[] {
	const weight = matchWeight(tier);
	const groupSize = new Map<number, number>();
	for (const row of rows) {
		groupSize.set(row.rank, (groupSize.get(row.rank) ?? 0) + 1);
	}
	const awards: ScorerAward[] = [];
	for (const row of rows) {
		const k = groupSize.get(row.rank) ?? 1;
		let pool = 0;
		for (let place = row.rank; place < row.rank + k; place++) {
			pool += SCORER_BONUS.places[place - 1] ?? 0;
		}
		const points = (pool / k) * weight;
		if (points > 0) {
			awards.push({ playerId: row.playerId, clubId: row.clubId, points });
		}
	}
	return awards;
}
