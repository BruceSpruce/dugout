import { describe, expect, it } from "vitest";

import {
	type RankingSeatRow,
	rankingOf,
	rankingSummary,
	rowsAround,
} from "./ranking";

const places = Array.from({ length: 140 }, (_, i) => ({ rank: i + 1 }));

describe("rowsAround", () => {
	it.each([
		[1, 1, 11],
		[5, 1, 15],
		[70, 60, 80],
		[130, 120, 140],
		[140, 130, 140],
	])("place %i shows places %i..%i", (rank, first, last) => {
		const out = rowsAround(places, rank).map((r) => r.rank);
		expect(out).toEqual(
			Array.from({ length: last - first + 1 }, (_, i) => first + i),
		);
	});
});

const seat = (
	coachId: number,
	over: Partial<RankingSeatRow> = {},
): RankingSeatRow => ({
	coach_id: coachId,
	name: `T${coachId}`,
	is_human: false,
	club_id: coachId * 10,
	club_name: `Club ${coachId}`,
	code: null,
	logo_url: null,
	points: 0,
	rank: coachId,
	prev_rank: coachId,
	tier: 4,
	season_points: null,
	last_delta: null,
	last_expected: null,
	...over,
});

describe("rankingOf / rankingSummary", () => {
	it("sorts by place and computes the change of place and the user's last match", () => {
		const ranking = rankingOf([
			seat(3, {
				is_human: true,
				prev_rank: 6,
				points: 12.5,
				season_points: 2.5,
				last_delta: 2.5,
				last_expected: 0.4,
			}),
			seat(1, { prev_rank: null }),
			seat(2, { prev_rank: 1, tier: null }),
		]);
		expect(ranking.rows.map((r) => r.rank)).toEqual([1, 2, 3]);
		expect(ranking.rows.map((r) => r.rankChange)).toEqual([0, -1, 3]);
		expect(ranking.rows[0]).toMatchObject({ seasonPoints: 0, lastDelta: null });
		expect(ranking.rows[1]?.tier).toBe(5);
		expect(rankingSummary(ranking)).toMatchObject({
			me: { coachId: 3, points: 12.5, seasonPoints: 2.5, lastDelta: 2.5 },
			total: 3,
			lastMatch: { delta: 2.5, expected: 0.4 },
		});
	});

	it("is empty before the game has start points", () => {
		const ranking = rankingOf([
			seat(1, { rank: null, prev_rank: null, is_human: true }),
			seat(2, { rank: null, prev_rank: null }),
		]);
		expect(ranking).toEqual({ rows: [], lastMatch: null });
		expect(rankingSummary(ranking)).toBeNull();
	});
});
