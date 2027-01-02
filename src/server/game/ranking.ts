// Coach ranking model: pure functions, no DB. The rows of the three views (round screen, ranking
// screen, match preview) and the input of pointsOfWrite shared by the step write and the preview.
// The SQL layer is coach-ranking.ts.

import { careerLeagueOf } from "~/engine/career-leagues";
import { coachRatingOffset } from "~/engine/coach-effect";
import { type PointsMatch, pointsOfWrite } from "~/engine/coach-points";
import { deriveSeed } from "~/engine/live-match";
import type { MatchModel } from "~/engine/match";
import { ageAt } from "~/engine/player-development";
import { CALENDAR, type CupId } from "~/engine/world-calendar";
import type { RoundFinish } from "./match-flow";
import { POOL_TIER } from "./world";

/**
 * An employed coach as the points read it (loadSeats): his current club's league competition and
 * tier in the season.
 */
export type SeatRow = {
	coach_id: number;
	club_id: number;
	points: number;
	competition_season_id: number | null;
	/** League api id of that competition (its country decides which positions are play-offs). */
	league_api_id: number | null;
	tier: number | null;
	/** Play-off competition of the club's match at the written position; missing or null = none. */
	playoff_competition_season_id?: number | null;
};

/**
 * Rating shift per club id for the matches of a step (coachRatingOffset of each seat's points and
 * its club's league tier in the season). A seat whose club plays in none of the season's leagues
 * gets no entry (0). Undefined in a career without start points (`seeded` false: every seat holds
 * 0 until the first step write), so nobody is shifted.
 */
export function coachOffsetsOf(
	seats: (SeatRow & { seeded: boolean })[],
): Map<number, number> | undefined {
	if (!seats[0]?.seeded) return undefined;
	const offsets = new Map<number, number>();
	for (const s of seats) {
		if (s.tier === null) continue;
		offsets.set(
			s.club_id,
			coachRatingOffset({ points: Number(s.points), tier: s.tier }),
		);
	}
	return offsets;
}

/**
 * Rating shift of one coach to show: coachRatingOffset of his points and tier, 0 in a career
 * without start points. Unrounded (the UI rounds).
 */
export function coachEffectOf(seat: {
	points: number;
	tier: number;
	seeded: boolean;
}): number {
	return seat.seeded
		? coachRatingOffset({ points: Number(seat.points), tier: seat.tier })
		: 0;
}

/** The part of a RoundFinish the points are computed from. */
export type PointsFinish = Pick<RoundFinish, "matches" | "models" | "ownModel">;

/**
 * The input of pointsOfWrite for the matches of `finish`: the user's match (no competition in the
 * row) gets its home club's one (after the league steps of its country: the play-off competition; at a cup
 * position: the competition of the cup its country plays there, from `cups`) and the model it was started
 * with. A match of a play-off competition (the one its clubs' seats name) counts with the tier of
 * its clubs and `playoff: true`;
 * a match of any cup competition (`cups`: the season's cup competitions by cup) with its own
 * `tier`, the higher tier (lower number) of the two clubs' leagues (the pool = 5). `models` holds only what the row knows; the
 * caller adds the missing ones. The luck seed comes from the game and the season, so the preview
 * and the write agree. Throws for a match without a competition, and for a cup match of a club
 * without a league tier.
 */
export function pointsInputOf(
	gameId: number,
	seasonNo: number,
	seats: SeatRow[],
	finish: PointsFinish,
	cups: ReadonlyMap<CupId, number> = new Map(),
): Parameters<typeof pointsOfWrite>[0] {
	const leagueOf = new Map<number, number>();
	const playoffOf = new Map<number, number>();
	/** Country per club id, of its league. */
	const countryOf = new Map<number, string>();
	const tiers = new Map<number, number>();
	const playoffs = new Set<number>();
	/** League tier per club id (cup matches). */
	const clubTier = new Map<number, number>();
	const cupCompetitions = new Set(cups.values());
	for (const s of seats) {
		if (s.competition_season_id === null || s.tier === null) continue;
		clubTier.set(s.club_id, s.tier);
		if (s.league_api_id !== null) {
			countryOf.set(s.club_id, careerLeagueOf(s.league_api_id).country);
		}
		leagueOf.set(s.club_id, s.competition_season_id);
		tiers.set(s.competition_season_id, s.tier);
		const playoff = s.playoff_competition_season_id;
		if (playoff === null || playoff === undefined) continue;
		playoffOf.set(s.club_id, playoff);
		tiers.set(playoff, s.tier);
		playoffs.add(playoff);
	}

	const models = new Map<number, MatchModel>(
		Object.entries(finish.models ?? {}).map(([id, m]) => [Number(id), m]),
	);
	/** Competition of the user's match at a league or play-off position of the club's country. */
	const ownCompetitionOf = (step: number, clubId: number) => {
		const country = countryOf.get(clubId);
		if (country === undefined) return undefined;
		return (
			CALENDAR.playoffRoundOf(step, country) !== null ? playoffOf : leagueOf
		).get(clubId);
	};
	/** Competition of the cup the clubs of the user's match play at a cup position. */
	const ownCupOf = (
		step: number,
		m: { homeClubId: number; awayClubId: number },
	) => {
		const country = countryOf.get(m.homeClubId) ?? countryOf.get(m.awayClubId);
		const at = country === undefined ? null : CALENDAR.cupAt(step, country);
		return at === null ? undefined : cups.get(at.cup);
	};
	const matches: PointsMatch[] = [];
	for (const m of finish.matches) {
		const competitionSeasonId =
			m.competitionSeasonId ??
			(CALENDAR.isCupPosition(m.step)
				? ownCupOf(m.step, m)
				: ownCompetitionOf(m.step, m.homeClubId));
		if (competitionSeasonId === undefined) {
			throw new Error(
				`coach-ranking: no competition for fixture ${m.fixtureId} of game ${gameId}`,
			);
		}
		// The user's match: its league plays the model the match was started with.
		if (m.competitionSeasonId === null && finish.ownModel) {
			models.set(competitionSeasonId, finish.ownModel);
		}
		let tier: number | undefined;
		if (cupCompetitions.has(competitionSeasonId)) {
			const home = clubTier.get(m.homeClubId);
			const away = clubTier.get(m.awayClubId);
			if (home === undefined || away === undefined) {
				throw new Error(
					`coach-ranking: no league tier for cup fixture ${m.fixtureId} of game ${gameId}`,
				);
			}
			tier = Math.min(home, away);
		}
		matches.push({
			...m,
			competitionSeasonId,
			playoff: playoffs.has(competitionSeasonId),
			...(tier === undefined ? {} : { tier }),
		});
	}
	return {
		matches,
		seats: new Map(
			seats.map((s) => [
				s.club_id,
				{ coachId: s.coach_id, points: Number(s.points) },
			]),
		),
		models,
		tiers,
		seed: deriveSeed(gameId, seasonNo),
	};
}

/**
 * The points delta of a club's coach in its match of `input`; null when the club has no seat or no
 * match there. For a club that plays once in the write.
 */
export function deltaOfClub(
	input: Parameters<typeof pointsOfWrite>[0],
	clubId: number,
): number | null {
	const coachId = input.seats.get(clubId)?.coachId;
	return (
		pointsOfWrite(input).deltas.find((d) => d.coachId === coachId)?.delta ??
		null
	);
}

/** A coach joined with his current club and his ledger, as loadRanking reads it. */
export type RankingSeatRow = {
	coach_id: number;
	name: string;
	is_human: boolean;
	nationality: string | null;
	/** ISO date (`yyyy-mm-dd`) or null. */
	birth_date: string | null;
	/** Current club; null (with its name, code and logo) for an unemployed coach. */
	club_id: number | null;
	club_name: string | null;
	code: string | null;
	logo_url: string | null;
	points: number;
	rank: number | null;
	prev_rank: number | null;
	tier: number | null;
	/** Sum of the ledger and the bonuses in the game's current season; null counts as 0. */
	season_points: number | null;
	/** The latest ledger row of the coach (by season, step); null = none. */
	last_delta: number | null;
	last_expected: number | null;
};

export type RankingRow = {
	/** Place in the world ranking (global, also in a tier filter). */
	rank: number;
	/** Places gained since before the last step write (negative = lost). */
	rankChange: number;
	coachId: number;
	/** Empty for a seat without a coach name (the UI shows a placeholder). */
	name: string;
	isHuman: boolean;
	nationality: string | null;
	/** Full years in the ranking's season; null without a birth date or a season year. */
	age: number | null;
	/** Current club; null for an unemployed coach. */
	clubId: number | null;
	clubName: string | null;
	clubCode: string | null;
	clubLogoUrl: string | null;
	/** Tier of the current club's league (POOL_TIER without a league or a club). */
	tier: number;
	points: number;
	seasonPoints: number;
	/** Delta of the coach's last match; null before the first one. */
	lastDelta: number | null;
	/** Rating shift of his team (coachRatingOffset of points and tier), unrounded. */
	coachEffect: number;
};

/** The user's last match in the ledger. */
export type LastMatch = { delta: number; expected: number };

export type Ranking = {
	/** Ranked seats by place; empty before the game has its start points. */
	rows: RankingRow[];
	lastMatch: LastMatch | null;
};

/**
 * The ranking of a game from its seat rows; seats without a rank (a background league, or a game
 * without start points) are left out. `seasonYear` (the
 * calendar year of the game's current season) is the year the ages are counted in.
 */
export function rankingOf(
	seats: RankingSeatRow[],
	seasonYear?: number,
): Ranking {
	const rows = seats
		.flatMap((s): RankingRow[] =>
			s.rank === null
				? []
				: [
						{
							rank: s.rank,
							rankChange: s.prev_rank === null ? 0 : s.prev_rank - s.rank,
							coachId: s.coach_id,
							name: s.name,
							isHuman: s.is_human,
							nationality: s.nationality,
							age:
								seasonYear === undefined
									? null
									: ageAt(s.birth_date, seasonYear),
							clubId: s.club_id,
							clubName: s.club_name,
							clubCode: s.code,
							clubLogoUrl: s.logo_url,
							tier: s.tier ?? POOL_TIER,
							points: Number(s.points),
							seasonPoints: Number(s.season_points ?? 0),
							lastDelta: s.last_delta === null ? null : Number(s.last_delta),
							coachEffect: coachRatingOffset({
								points: Number(s.points),
								tier: s.tier ?? POOL_TIER,
							}),
						},
					],
		)
		.sort((a, b) => a.rank - b.rank);
	const human = seats.find((s) => s.is_human);
	return {
		rows,
		lastMatch:
			!human || human.last_delta === null || human.last_expected === null
				? null
				: {
						delta: Number(human.last_delta),
						expected: Number(human.last_expected),
					},
	};
}

/** Ranking filter value for coaches without a club. */
export const NO_CLUB_TIER = 0;

/**
 * Rows of one level by the current club's tier (places stay global); `NO_CLUB_TIER` = the
 * unemployed; undefined = everyone.
 */
export function filterRankingByTier(
	rows: RankingRow[],
	tier: number | undefined,
): RankingRow[] {
	if (tier === undefined) return rows;
	if (tier === NO_CLUB_TIER) return rows.filter((r) => r.clubId === null);
	return rows.filter((r) => r.clubId !== null && r.tier === tier);
}

/** Places shown above and below the user in the mini table of the round screen. */
export const AROUND_RADIUS = 10;

/** The rows within `radius` places of `rank` (fewer near the top and the bottom). */
export function rowsAround<T extends { rank: number }>(
	rows: T[],
	rank: number,
	radius: number = AROUND_RADIUS,
): T[] {
	return rows.filter((r) => Math.abs(r.rank - rank) <= radius);
}

export type RankingSummary = {
	me: RankingRow;
	around: RankingRow[];
	/** Number of ranked coaches. */
	total: number;
	lastMatch: LastMatch | null;
};

/** The round screen part of a ranking; null when the user has no place yet. */
export function rankingSummary(ranking: Ranking): RankingSummary | null {
	const me = ranking.rows.find((r) => r.isHuman);
	if (!me) return null;
	return {
		me,
		around: rowsAround(ranking.rows, me.rank),
		total: ranking.rows.length,
		lastMatch: ranking.lastMatch,
	};
}

/**
 * Best place of a coach in the world ranking after a step write: the first write sets it, a
 * strictly better place replaces it (with its season), otherwise the previous best stays. A coach
 * without a place (a background league) has no best one. Mirrors the SQL of rerankCoaches.
 */
export function nextBestRank(
	prevBest: number | null,
	prevSeason: number | null,
	rank: number | null,
	seasonNo: number,
): { bestRank: number | null; bestRankSeason: number | null } {
	if (rank === null) return { bestRank: null, bestRankSeason: null };
	if (prevBest === null || prevSeason === null || rank < prevBest) {
		return { bestRank: rank, bestRankSeason: seasonNo };
	}
	return { bestRank: prevBest, bestRankSeason: prevSeason };
}
