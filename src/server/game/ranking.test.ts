import { describe, expect, it } from "vitest";

import { COACH_EFFECT, coachRatingOffset } from "~/engine/coach-effect";
import {
	COACH_POINTS,
	matchWeight,
	PLAYOFF_WEIGHT_FACTOR,
	pointsOfWrite,
} from "~/engine/coach-points";
import { MATCH_MODEL } from "~/engine/match";
import {
	CALENDAR,
	COPA_DEL_REY_ID,
	type CupId,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
	WORLD_STEPS,
} from "~/engine/world-calendar";
import {
	coachEffectOf,
	coachOffsetsOf,
	filterRankingByTier,
	NO_CLUB_TIER,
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
	nationality: "England",
	birth_date: "1980-03-01",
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
		league_api_id: clubId <= 2 ? 40 : 39,
		tier: clubId <= 2 ? 2 : 1,
		playoff_competition_season_id: clubId <= 2 ? PLAYOFF : null,
	}));
	const match = (
		over: Partial<PointsFinish["matches"][number]>,
	): PointsFinish["matches"][number] => ({
		fixtureId: 1,
		competitionSeasonId: PLAYOFF,
		step: CALENDAR.PLAYOFF_POSITIONS.semi1,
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
		const league = inputOf(
			match({
				competitionSeasonId: LEAGUE,
				step: CALENDAR.positionOfLeagueStep(WORLD_STEPS),
			}),
		);
		expect(league.matches[0]?.playoff).toBe(false);
		expect(pointsOfWrite(input).deltas[0]?.delta).toBeCloseTo(
			PLAYOFF_WEIGHT_FACTOR * (pointsOfWrite(league).deltas[0]?.delta ?? 0),
		);
	});

	it("a Spanish finalist plays in the play-off of another league of his tier", () => {
		const spain = seats.map((s) => ({
			...s,
			tier: 4,
			league_api_id: 874 + s.club_id,
			competition_season_id: s.club_id,
			// Clubs 1 and 2 (leagues 875 and 876) meet in the competition of 877.
			playoff_competition_season_id: s.club_id <= 2 ? 877 : null,
		}));
		const input = pointsInputOf(7, 1, spain, {
			matches: [match({ competitionSeasonId: 877, step: 64 })],
		});
		expect(input.matches[0]).toMatchObject({
			competitionSeasonId: 877,
			playoff: true,
		});
		expect(input.tiers.get(877)).toBe(4);
		expect(pointsOfWrite(input).deltas).toHaveLength(2);
	});

	it("the user's match (no competition): the play-off after the last league step, else the league", () => {
		const own = (step: number) =>
			inputOf(match({ competitionSeasonId: null, step })).matches[0];
		expect(own(CALENDAR.PLAYOFF_POSITIONS.final)).toMatchObject({
			competitionSeasonId: PLAYOFF,
			playoff: true,
		});
		expect(own(CALENDAR.positionOfLeagueStep(WORLD_STEPS))).toMatchObject({
			competitionSeasonId: LEAGUE,
			playoff: false,
		});
	});

	describe("cup matches (league-cup p3)", () => {
		const CUP = 4800;
		// Clubs 1-2 Championship, 3-4 PL, 5 League Two; every seat sees the season's cup.
		const cupSeats: SeatRow[] = [
			...seats,
			{
				coach_id: 105,
				club_id: 5,
				points: 0,
				competition_season_id: 42,
				league_api_id: 42,
				tier: 4,
				playoff_competition_season_id: null,
			},
		];
		const cups = new Map([[LEAGUE_CUP_ID, CUP] as const]);
		const cupStep = CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 2);
		const leagueModel = { ...MATCH_MODEL, homeAdvantage: 0.11 };
		const cupModel = { ...MATCH_MODEL, homeAdvantage: 0.33 };
		const cupInput = (
			matches: PointsFinish["matches"],
			ownModel?: typeof MATCH_MODEL,
		) =>
			pointsInputOf(
				7,
				1,
				cupSeats,
				{
					matches,
					models: { [LEAGUE]: leagueModel, [CUP]: cupModel },
					...(ownModel ? { ownModel } : {}),
				},
				cups,
			);

		it("the user's cup match maps to the cup with the cup model; the league model is untouched", () => {
			const ownCupModel = { ...cupModel, homeAdvantage: 0.2 };
			const input = cupInput(
				[match({ competitionSeasonId: null, step: cupStep })],
				ownCupModel,
			);
			expect(input.matches[0]).toMatchObject({
				competitionSeasonId: CUP,
				playoff: false,
				tier: 2,
			});
			expect(input.models.get(CUP)).toEqual(ownCupModel);
			expect(input.models.get(LEAGUE)).toEqual(leagueModel);
			// The same club at a league position still maps to its league.
			const league = cupInput([
				match({
					competitionSeasonId: null,
					step: CALENDAR.positionOfLeagueStep(3),
				}),
			]);
			expect(league.matches[0]).toMatchObject({ competitionSeasonId: LEAGUE });
			expect(league.matches[0]?.tier).toBeUndefined();
		});

		it("an L2 vs PL cup match counts with tier 1 (the higher tier of the two)", () => {
			const input = cupInput([
				match({
					competitionSeasonId: CUP,
					step: cupStep,
					homeClubId: 5,
					awayClubId: 3,
				}),
			]);
			expect(input.matches[0]).toMatchObject({ tier: 1, playoff: false });
			expect(input.tiers.has(CUP)).toBe(false);
			const [home] = pointsOfWrite(input).deltas;
			// L2 beats PL 1-0: stake of a tier-1 match, without the play-off factor.
			const stake = COACH_POINTS.base * matchWeight(1);
			expect(home?.delta).toBeGreaterThan(
				stake * (1 - (home?.expected ?? 0)) * (1 - COACH_POINTS.luck) - 1e-9,
			);
			// The user's cup match of an L2 club against a Championship club: tier 2.
			const own = cupInput([
				match({
					competitionSeasonId: null,
					step: cupStep,
					homeClubId: 1,
					awayClubId: 5,
				}),
			]);
			expect(own.matches[0]).toMatchObject({
				competitionSeasonId: CUP,
				tier: 2,
			});
		});

		it("two cups at one position: the user's match belongs to the cup of his country", () => {
			const step = CALENDAR.positionOfCupRound(COPA_DEL_REY_ID, 9);
			expect(CALENDAR.positionOfCupRound(FA_CUP_ID, 9)).toBe(step);
			const spanish = seats.map((s) => ({
				...s,
				coach_id: s.coach_id + 100,
				club_id: s.club_id + 100,
				league_api_id: 140,
			}));
			const both = new Map<CupId, number>([
				[FA_CUP_ID, 4500],
				[COPA_DEL_REY_ID, 14300],
			]);
			const competitionOf = (homeClubId: number, awayClubId: number) =>
				pointsInputOf(
					7,
					1,
					[...seats, ...spanish],
					{
						matches: [
							match({
								competitionSeasonId: null,
								step,
								homeClubId,
								awayClubId,
							}),
						],
					},
					both,
				).matches[0]?.competitionSeasonId;
			expect(competitionOf(1, 2)).toBe(4500);
			expect(competitionOf(101, 102)).toBe(14300);
		});

		it("throws for a cup match of a club without a league tier", () => {
			expect(() =>
				cupInput([
					match({
						competitionSeasonId: CUP,
						step: cupStep,
						homeClubId: 1,
						awayClubId: 99,
					}),
				]),
			).toThrow("no league tier");
		});

		it("two cups: each cup competition counts as a cup; a pool club's tier is 5", () => {
			const FA = 4500;
			const poolSeat: SeatRow = {
				coach_id: 106,
				club_id: 6,
				points: 0,
				competition_season_id: 900001,
				league_api_id: 900001,
				tier: 5,
				playoff_competition_season_id: null,
			};
			const input = pointsInputOf(
				7,
				1,
				[...cupSeats, poolSeat],
				{
					matches: [
						match({
							competitionSeasonId: FA,
							step: cupStep,
							homeClubId: 6,
							awayClubId: 5,
						}),
						match({
							competitionSeasonId: CUP,
							step: cupStep,
							homeClubId: 5,
							awayClubId: 3,
						}),
					],
				},
				new Map([
					[LEAGUE_CUP_ID, CUP],
					[FA_CUP_ID, FA],
				]),
			);
			expect(input.matches[0]).toMatchObject({
				competitionSeasonId: FA,
				tier: 4,
			});
			expect(input.matches[1]).toMatchObject({
				competitionSeasonId: CUP,
				tier: 1,
			});
			expect(input.tiers.has(FA)).toBe(false);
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

	it("keeps an unemployed coach: no club, pool tier, his frozen points and rank", () => {
		const ranking = rankingOf([
			seat(1),
			seat(2, {
				club_id: null,
				club_name: null,
				code: null,
				logo_url: null,
				tier: null,
				points: 40,
				season_points: null,
			}),
			seat(3, { is_human: true }),
		]);
		expect(ranking.rows.map((r) => r.coachId)).toEqual([1, 2, 3]);
		expect(ranking.rows[1]).toMatchObject({
			clubId: null,
			clubName: null,
			tier: 5,
			points: 40,
			seasonPoints: 0,
		});
		expect(rankingSummary(ranking)?.total).toBe(3);
	});

	it("leaves out the coaches of the background leagues (points, no rank): lists, counters and neighbours", () => {
		const ranking = rankingOf([
			seat(8, { rank: null, prev_rank: null, tier: 1, points: 4000 }),
			seat(1, { tier: 1, points: 3000 }),
			seat(9, { rank: null, prev_rank: null, tier: 1, points: 2000 }),
			seat(2, { is_human: true, points: 10 }),
		]);
		expect(ranking.rows.map((r) => r.coachId)).toEqual([1, 2]);
		expect(filterRankingByTier(ranking.rows, 1)).toHaveLength(1);
		const summary = rankingSummary(ranking);
		expect(summary?.total).toBe(2);
		expect(summary?.around.map((r) => r.coachId)).toEqual([1, 2]);
	});

	it("filters by the current tier; 0 lists exactly the unemployed (also not under the pool tier)", () => {
		const { rows } = rankingOf([
			seat(1, { tier: 1 }),
			seat(2, { tier: null }),
			seat(3, {
				club_id: null,
				club_name: null,
				code: null,
				logo_url: null,
				tier: null,
			}),
		]);
		const ids = (t: number | undefined) =>
			filterRankingByTier(rows, t).map((r) => r.coachId);
		expect(ids(undefined)).toEqual([1, 2, 3]);
		expect(ids(1)).toEqual([1]);
		expect(ids(5)).toEqual([2]);
		expect(ids(NO_CLUB_TIER)).toEqual([3]);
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

	it("rankingOf: nationality and age (full years on 1 July of the season year; null without a year or a date)", () => {
		const { rows } = rankingOf(
			[seat(1), seat(2, { birth_date: null, nationality: null })],
			2024,
		);
		expect(rows[0]).toMatchObject({ nationality: "England", age: 44 });
		expect(rows[1]).toMatchObject({ nationality: null, age: null });
		expect(rankingOf([seat(1)]).rows[0]?.age).toBeNull();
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
		league_api_id: tier === null ? null : 38 + tier,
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
	it("a coach without a place has no best one either", () => {
		const none = { bestRank: null, bestRankSeason: null };
		expect(nextBestRank(null, null, null, 1)).toEqual(none);
		expect(nextBestRank(9, 2, null, 3)).toEqual(none);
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
