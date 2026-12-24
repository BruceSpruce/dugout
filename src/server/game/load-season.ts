// DB layer for the season summary and game history: thin SQL, the logic lives in season-summary.ts.

import { sql } from "drizzle-orm";

import type { FixtureResult } from "~/engine/club-strength";
import type { Db } from "~/import/api-football/load";
import type { DbOrTx } from "~/server/db/types";
import { humanClubBySeason } from "./career-club";
import type { RatingInput } from "./league-ratings";
import { loadCareer } from "./load-career";
import { loadSeasonClubs } from "./load-round-screen";
import type { StandingsGoal } from "./standings";

export type SeasonGame = {
	/**
	 * The human's club in the requested season (humanClubBySeason); without `seasonNo` his current
	 * club, null while he is unemployed.
	 */
	clubId: number | null;
	/** The game's current season. */
	seasonNo: number;
	/** The game's position in it (dugout_game.current_round). */
	step: number;
	leagueApiId: number;
	/** Competition season of the human's league in the requested season. */
	competitionSeasonId: number;
	clubs: {
		clubId: number;
		name: string;
		code: string | null;
		logoUrl: string | null;
		country: string | null;
	}[];
};

/** The human's league per season of the game: its world competition and his club in it. */
export type HumanLeague = {
	seasonNo: number;
	competitionSeasonId: number;
	leagueApiId: number;
	/** The human's club of that season (humanClubBySeason). */
	clubId: number;
};

/**
 * The human's club of every season of the game (humanClubBySeason over his season rows; a season
 * without rows gets his current club), one season only when `seasonNo` is given.
 */
export async function loadHumanSeasonClubs(
	db: DbOrTx,
	gameId: number,
	seasonNo?: number,
): Promise<Map<number, number>> {
	const [g] = await db.execute<{
		season_no: number;
		club_id: number | null;
		coach_id: number | null;
	}>(
		sql`select g.season_no, h.club_id, h.id as coach_id
			from dugout_game g
			left join dugout_game_coach h on h.game_id = g.id and h.is_human
			where g.id = ${gameId}`,
	);
	if (!g || g.coach_id === null) return new Map();
	const rows = await db.execute<{
		season_no: number;
		club_id: number;
		left_position: number | null;
	}>(
		sql`select s.season_no, s.club_id, s.left_position
			from dugout_game_coach_season s
			where s.game_id = ${gameId} and s.coach_id = ${g.coach_id}
				and (${seasonNo ?? null}::int is null or s.season_no = ${seasonNo ?? null}::int)`,
	);
	const seasons =
		seasonNo === undefined
			? Array.from({ length: g.season_no }, (_, i) => i + 1)
			: [seasonNo];
	return humanClubBySeason(
		rows.map((r) => ({
			seasonNo: r.season_no,
			clubId: r.club_id,
			leftPosition: r.left_position,
		})),
		seasons,
		g.club_id,
	);
}

/**
 * The human's league per season of the game (a league row of game_competition of that season
 * whose fixtures include his club of that season, loadHumanSeasonClubs; play-offs are not
 * leagues), by season; one season only when `seasonNo` is given. A season without his club is
 * left out.
 */
export async function loadHumanLeagues(
	db: Db,
	gameId: number,
	seasonNo?: number,
): Promise<HumanLeague[]> {
	const clubs = await loadHumanSeasonClubs(db, gameId, seasonNo);
	if (clubs.size === 0) return [];
	const rows = await db.execute<{
		season_no: number;
		competition_season_id: number;
		league_api_id: number;
		club_id: number;
	}>(
		sql`select distinct on (gc.season_no) gc.season_no, gc.competition_season_id, cs.league_api_id,
				hc.club_id
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join (values ${sql.join(
				[...clubs].map(([s, c]) => sql`(${s}::int, ${c}::int)`),
				sql`, `,
			)}) as hc(season_no, club_id) on hc.season_no = gc.season_no
			where gc.game_id = ${gameId} and gc.stage = 'league'
				and exists (
					select 1 from dugout_fixture f
					where f.competition_season_id = gc.competition_season_id
						and (f.home_club_id = hc.club_id or f.away_club_id = hc.club_id)
				)
			order by gc.season_no, gc.tier, gc.competition_season_id`,
	);
	return rows.map((r) => ({
		seasonNo: r.season_no,
		competitionSeasonId: r.competition_season_id,
		leagueApiId: r.league_api_id,
		clubId: r.club_id,
	}));
}

/**
 * The human's club and league (with its clubs) in season `seasonNo` (his club of that season,
 * loadHumanLeagues), or without `seasonNo` the league the career shows (Career.human) with his
 * current club, plus the game's current season; null when the game or that league is missing.
 */
export async function loadSeasonGame(
	db: Db,
	gameId: number,
	seasonNo?: number,
): Promise<SeasonGame | null> {
	const career = await loadCareer(db, gameId);
	if (!career) return null;
	const league =
		seasonNo === undefined
			? { ...career.human }
			: ((await loadHumanLeagues(db, gameId, seasonNo))[0] ??
				(seasonNo === career.seasonNo ? { ...career.human } : undefined));
	if (!league) return null;
	const clubs = await loadSeasonClubs(db, league.competitionSeasonId);
	return {
		clubId: league.clubId,
		seasonNo: career.seasonNo,
		step: career.step,
		leagueApiId: league.leagueApiId,
		competitionSeasonId: league.competitionSeasonId,
		clubs,
	};
}

/** Results of one season of the game in one competition season, with the fixture's id, round and clubs. */
export async function loadSeasonResults(
	db: Db,
	gameId: number,
	seasonNo: number,
	competitionSeasonId: number,
): Promise<(FixtureResult & { fixtureId: number; round: number })[]> {
	const rows = await db.execute<{
		fixture_id: number;
		round: number;
		home_club_id: number;
		away_club_id: number;
		home_goals: number;
		away_goals: number;
	}>(
		sql`select r.fixture_id, f.round, f.home_club_id, f.away_club_id, r.home_goals, r.away_goals
			from dugout_game_result r join dugout_fixture f on f.id = r.fixture_id
			where r.game_id = ${gameId} and r.season_no = ${seasonNo}
				and f.competition_season_id = ${competitionSeasonId}`,
	);
	return rows.map((r) => ({
		fixtureId: r.fixture_id,
		round: r.round,
		homeClubId: r.home_club_id,
		awayClubId: r.away_club_id,
		homeGoals: r.home_goals,
		awayGoals: r.away_goals,
	}));
}

/**
 * Results of all completed seasons (season_no < `beforeSeasonNo`, see completedBefore), each
 * season in the human's league of that season (see loadHumanLeagues).
 */
export async function loadCompletedResults(
	db: Db,
	gameId: number,
	beforeSeasonNo: number,
	leagues: HumanLeague[],
): Promise<(FixtureResult & { seasonNo: number })[]> {
	const pairs = leagues.filter((l) => l.seasonNo < beforeSeasonNo);
	if (pairs.length === 0) return [];
	const rows = await db.execute<{
		season_no: number;
		home_club_id: number;
		away_club_id: number;
		home_goals: number;
		away_goals: number;
	}>(
		sql`select r.season_no, f.home_club_id, f.away_club_id, r.home_goals, r.away_goals
			from dugout_game_result r join dugout_fixture f on f.id = r.fixture_id
			join (values ${sql.join(
				pairs.map(
					(l) => sql`(${l.seasonNo}::int, ${l.competitionSeasonId}::int)`,
				),
				sql`, `,
			)}) as hl(season_no, competition_season_id)
				on hl.season_no = r.season_no and hl.competition_season_id = f.competition_season_id
			where r.game_id = ${gameId} and r.season_no < ${beforeSeasonNo}`,
	);
	return rows.map((r) => ({
		seasonNo: r.season_no,
		homeClubId: r.home_club_id,
		awayClubId: r.away_club_id,
		homeGoals: r.home_goals,
		awayGoals: r.away_goals,
	}));
}

/** Goals of one season of the game in one competition season with the scorer's name (null scorer = unknown). */
export async function loadSeasonGoals(
	db: Db,
	gameId: number,
	seasonNo: number,
	competitionSeasonId: number,
): Promise<StandingsGoal[]> {
	const rows = await db.execute<{
		fixture_id: number;
		minute: number;
		side: "home" | "away";
		player_id: number | null;
		player_name: string | null;
	}>(
		sql`select g.fixture_id, g.minute, g.side, g.player_id, p.name as player_name
			from dugout_game_goal g
			join dugout_fixture f on f.id = g.fixture_id
			left join dugout_player p on p.id = g.player_id
			where g.game_id = ${gameId} and g.season_no = ${seasonNo}
				and f.competition_season_id = ${competitionSeasonId}
			order by g.fixture_id, g.seq`,
	);
	return rows.map((r) => ({
		fixtureId: r.fixture_id,
		minute: r.minute,
		side: r.side,
		playerId: r.player_id,
		playerName: r.player_name,
	}));
}

/** The appearances of one player for one club in a competition season. */
export type ClubRatingRow = {
	playerId: number;
	playerName: string;
	clubId: number;
	/** Appearances with a rating, and the sum of their ratings in tenths. */
	ratedApps: number;
	ratingTenthsSum: number;
	/** The latest appearance for the club: position in the season, then fixture id. */
	lastStep: number;
	lastFixtureId: number;
};

/**
 * One row per player with a rated match, under the club of his latest match (rated or not): a
 * player who moved during the season is one row with the ratings of both clubs.
 */
export function seasonRatingsOf(rows: readonly ClubRatingRow[]): RatingInput[] {
	const byPlayer = new Map<number, ClubRatingRow>();
	for (const r of rows) {
		const seen = byPlayer.get(r.playerId);
		if (!seen) {
			byPlayer.set(r.playerId, { ...r });
			continue;
		}
		seen.ratedApps += r.ratedApps;
		seen.ratingTenthsSum += r.ratingTenthsSum;
		if (
			(r.lastStep - seen.lastStep || r.lastFixtureId - seen.lastFixtureId) > 0
		) {
			seen.clubId = r.clubId;
			seen.lastStep = r.lastStep;
			seen.lastFixtureId = r.lastFixtureId;
		}
	}
	return [...byPlayer.values()]
		.filter((r) => r.ratedApps > 0)
		.map(({ lastStep, lastFixtureId, ...rating }) => rating);
}

/** Per player of one competition season of the game: rated matches and the sum of their ratings (tenths). */
export async function loadSeasonRatings(
	db: Db,
	gameId: number,
	seasonNo: number,
	competitionSeasonId: number,
): Promise<RatingInput[]> {
	const rows = await db.execute<{
		player_id: number;
		player_name: string;
		club_id: number;
		rated_apps: number;
		rating_sum: number;
		last_step: number;
		last_fixture_id: number;
	}>(
		sql`select pm.player_id, p.name as player_name, pm.club_id,
				count(pm.rating)::int as rated_apps, coalesce(sum(pm.rating), 0)::int as rating_sum,
				max(pm.step)::int as last_step,
				(array_agg(pm.fixture_id order by pm.step desc, pm.fixture_id desc))[1] as last_fixture_id
			from dugout_game_player_match pm
			join dugout_fixture f on f.id = pm.fixture_id
			join dugout_player p on p.id = pm.player_id
			where pm.game_id = ${gameId} and pm.season_no = ${seasonNo}
				and f.competition_season_id = ${competitionSeasonId}
			group by pm.player_id, p.name, pm.club_id`,
	);
	return seasonRatingsOf(
		rows.map((r) => ({
			playerId: r.player_id,
			playerName: r.player_name,
			clubId: r.club_id,
			ratedApps: r.rated_apps,
			ratingTenthsSum: r.rating_sum,
			lastStep: r.last_step,
			lastFixtureId: r.last_fixture_id,
		})),
	);
}
