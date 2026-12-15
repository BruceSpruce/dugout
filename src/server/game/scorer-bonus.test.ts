import { describe, expect, it } from "vitest";

import { matchWeight } from "~/engine/coach-points";
import { type ScorerList, scorerDeltasOf } from "./scorer-bonus";
import type { StandingsGoal } from "./standings";

/** One fixture per club pair (club 1 at home), goals of `scorers`: playerId → [clubId, goals]. */
function listOf(
	tier: number,
	scorers: Record<number, [club: number, goals: number]>,
): ScorerList {
	const fixtures = [
		{ fixtureId: 1, round: 1, homeClubId: 1, awayClubId: 2 },
		{ fixtureId: 2, round: 1, homeClubId: 3, awayClubId: 4 },
		{ fixtureId: 3, round: 1, homeClubId: 5, awayClubId: 6 },
	];
	const goals: StandingsGoal[] = [];
	for (const [player, [club, n]] of Object.entries(scorers)) {
		const fixture = fixtures.find(
			(f) => f.homeClubId === club || f.awayClubId === club,
		);
		if (!fixture) throw new Error(`no fixture for club ${club}`);
		for (let i = 0; i < n; i++) {
			goals.push({
				fixtureId: fixture.fixtureId,
				minute: 10 + i,
				side: fixture.homeClubId === club ? "home" : "away",
				playerId: Number(player),
				playerName: `P${player}`,
			});
		}
	}
	return { tier, fixtures, goals };
}

const deltaOf = (
	deltas: ReturnType<typeof scorerDeltasOf>,
	coachId: number,
	clubId: number,
) => deltas.find((d) => d.coachId === coachId && d.clubId === clubId)?.delta;

describe("scorerDeltasOf", () => {
	const league = listOf(2, {
		101: [1, 9],
		102: [2, 8],
		103: [3, 7],
		104: [1, 6],
		105: [5, 5],
		106: [6, 1],
	});
	const w2 = matchWeight(2);

	it("gives a whole-season coach the award of his club's scorer", () => {
		const deltas = scorerDeltasOf([league], [{ coachId: 20, clubId: 2 }]);
		expect(deltaOf(deltas, 20, 2)).toBeCloseTo(40 * w2);
	});

	it("sums two scorers of one coach", () => {
		const deltas = scorerDeltasOf([league], [{ coachId: 10, clubId: 1 }]);
		expect(deltaOf(deltas, 10, 1)).toBeCloseTo((50 + 20) * w2);
	});

	it("gives nothing to a club without a whole-season coach", () => {
		// Club 3 (place 3) has no whole-season seat (winter change): no row gets its points.
		const deltas = scorerDeltasOf(
			[league],
			[
				{ coachId: 10, clubId: 1 },
				{ coachId: 50, clubId: 5 },
			],
		);
		expect(deltas.map((d) => d.clubId).sort()).toEqual([1, 5]);
		expect(deltaOf(deltas, 50, 5)).toBeCloseTo(10 * w2);
	});

	it("leaves a seat without a top-5 scorer at 0", () => {
		const deltas = scorerDeltasOf([league], [{ coachId: 60, clubId: 6 }]);
		expect(deltaOf(deltas, 60, 6)).toBe(0);
	});

	it("sums league and cup awards into one row", () => {
		const cup = listOf(1, { 102: [2, 3] });
		const deltas = scorerDeltasOf([league, cup], [{ coachId: 20, clubId: 2 }]);
		expect(deltas).toHaveLength(1);
		expect(deltaOf(deltas, 20, 2)).toBeCloseTo(40 * w2 + 50 * matchWeight(1));
	});
});
