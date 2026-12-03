import { describe, expect, it } from "vitest";

import { COACH_EFFECT, coachRatingOffset } from "~/engine/coach-effect";
import {
	COACH_POINTS,
	matchWeight,
	PLAYOFF_WEIGHT_FACTOR,
	pointsOfWrite,
} from "~/engine/coach-points";
import {
	coachEffectOf,
	coachOffsetsOf,
	nextBestRank,
	type PointsFinish,
	pointsInputOf,
	type RankingSeatRow,
	rankingOf,
	rankingSummary,
	rowsAround,
	type SeatRow,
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

describe("pointsInputOf", () => {
	const LEAGUE = 40;
	const PLAYOFF = 900;
	// Two Championship clubs whose league has a play-off competition, two PL clubs without one.
	const seats: SeatRow[] = [1, 2, 3, 4].map((clubId) => ({
		coach_id: 100 + clubId,
		club_id: clubId,
		points: 0,
		competition_season_id: clubId <= 2 ? LEAGUE : 39,
		tier: clubId <= 2 ? 2 : 1,
		playoff_competition_season_id: clubId <= 2 ? PLAYOFF : null,
	}));
	const match = (
		over: Partial<PointsFinish["matches"][number]>,
	): PointsFinish["matches"][number] => ({
		fixtureId: 1,
		competitionSeasonId: PLAYOFF,
		step: 47,
		homeClubId: 1,
		awayClubId: 2,
		homeGoals: 1,
		awayGoals: 0,
		...over,
	});
	const inputOf = (...matches: PointsFinish["matches"]) =>
		pointsInputOf(7, 1, seats, { matches });

	it("a play-off match counts with its league's tier and the play-off weight", () => {
		const input = inputOf(match({}));
		expect(input.matches[0]).toMatchObject({
			competitionSeasonId: PLAYOFF,
			playoff: true,
		});
		expect(input.tiers.get(PLAYOFF)).toBe(2);
		const league = inputOf(match({ competitionSeasonId: LEAGUE, step: 46 }));
		expect(league.matches[0]?.playoff).toBe(false);
		expect(pointsOfWrite(input).deltas[0]?.delta).toBeCloseTo(
			PLAYOFF_WEIGHT_FACTOR * (pointsOfWrite(league).deltas[0]?.delta ?? 0),
		);
	});

	it("the user's match (no competition): the play-off after step 46, else the league", () => {
		const own = (step: number) =>
			inputOf(match({ competitionSeasonId: null, step })).matches[0];
		expect(own(49)).toMatchObject({
			competitionSeasonId: PLAYOFF,
			playoff: true,
		});
		expect(own(46)).toMatchObject({
			competitionSeasonId: LEAGUE,
			playoff: false,
		});
	});

	it("the luck seed follows the game and the season", () => {
		const seedOf = (gameId: number, seasonNo: number) =>
			pointsInputOf(gameId, seasonNo, seats, { matches: [match({})] }).seed;
		expect(seedOf(7, 1)).toBe(seedOf(7, 1));
		expect(new Set([seedOf(7, 1), seedOf(7, 2), seedOf(8, 1)]).size).toBe(3);
	});

	it("throws for a play-off step of a club whose league has no play-off", () => {
		expect(() =>
			inputOf(
				match({ competitionSeasonId: null, homeClubId: 3, awayClubId: 4 }),
			),
		).toThrow("no competition");
	});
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

describe("coach effect (coach-strength-effect p3)", () => {
	it("rankingOf: coachEffect = coachRatingOffset of the row's points and tier (null tier = pool)", () => {
		const ranking = rankingOf([
			seat(1, { points: 1e6, tier: 1 }),
			seat(2, { points: 100, tier: 3 }),
			seat(3, { points: 0, tier: null, is_human: true }),
		]);
		expect(ranking.rows.map((r) => r.coachEffect)).toEqual([
			coachRatingOffset({ points: 1e6, tier: 1 }),
			coachRatingOffset({ points: 100, tier: 3 }),
			coachRatingOffset({ points: 0, tier: 5 }),
		]);
		expect(ranking.rows[0]?.coachEffect).toBe(COACH_EFFECT.maxRating);
		expect(ranking.rows[2]?.coachEffect).toBe(-COACH_EFFECT.maxRating);
	});

	const seatRow = (
		clubId: number,
		points: number,
		tier: number | null,
		seeded = true,
	) => ({
		coach_id: 100 + clubId,
		club_id: clubId,
		points,
		competition_season_id: tier === null ? null : 1000 + tier,
		tier,
		seeded,
	});

	it("coachOffsetsOf: an entry per seat with a league tier, none for a club outside the season's leagues", () => {
		const half = (tier: number) =>
			0.5 * COACH_POINTS.seedScale * matchWeight(tier);
		const offsets = coachOffsetsOf([
			seatRow(1, half(1), 1),
			seatRow(2, 4 * half(2), 2),
			seatRow(3, 0, 4),
			seatRow(4, 500, null),
		]);
		expect(offsets).toBeDefined();
		expect(offsets?.get(1)).toBeCloseTo(0);
		expect(offsets?.get(2)).toBe(COACH_EFFECT.maxRating);
		expect(offsets?.get(3)).toBe(-COACH_EFFECT.maxRating);
		expect(offsets?.has(4)).toBe(false);
		expect(offsets?.size).toBe(3);
	});

	it("a career without start points: no map, effect 0", () => {
		expect(
			coachOffsetsOf([seatRow(1, 0, 1, false), seatRow(2, 0, 4, false)]),
		).toBeUndefined();
		expect(coachOffsetsOf([])).toBeUndefined();
		expect(coachEffectOf({ points: 0, tier: 4, seeded: false })).toBe(0);
		expect(coachEffectOf({ points: 0, tier: 4, seeded: true })).toBe(
			-COACH_EFFECT.maxRating,
		);
		expect(coachEffectOf({ points: 300, tier: 2, seeded: true })).toBe(
			coachRatingOffset({ points: 300, tier: 2 }),
		);
	});
});

describe("nextBestRank", () => {
	it("the first write sets rank and season", () => {
		expect(nextBestRank(null, null, 12, 1)).toEqual({
			bestRank: 12,
			bestRankSeason: 1,
		});
	});
	it("a strictly better rank replaces it with its season", () => {
		expect(nextBestRank(12, 1, 9, 2)).toEqual({
			bestRank: 9,
			bestRankSeason: 2,
		});
	});
	it("the same or a worse rank keeps the previous one", () => {
		expect(nextBestRank(9, 2, 9, 3)).toEqual({
			bestRank: 9,
			bestRankSeason: 2,
		});
		expect(nextBestRank(9, 2, 15, 3)).toEqual({
			bestRank: 9,
			bestRankSeason: 2,
		});
	});
});
