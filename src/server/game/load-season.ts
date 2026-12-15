// DB layer for the season summary and game history: thin SQL, the logic lives in season-summary.ts.

import { sql } from "drizzle-orm";

import type { FixtureResult } from "~/engine/club-strength";
import type { Db } from "~/import/api-football/load";
import type { RatingInput } from "./league-ratings";
import { loadCareer } from "./load-career";
import { loadSeasonClubs } from "./load-round-screen";
import type { StandingsGoal } from "./standings";

export type SeasonGame = {
	clubId: number;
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

/** The human's league in one season of the game (or in every season): its world competition. */
export type HumanLeague = {
	seasonNo: number;
	competitionSeasonId: number;
	leagueApiId: number;
};

/**
 * The human's league per season of the game (a league row of game_competition of that season
 * whose fixtures include the human's club; play-offs are not leagues), by season; one season only
 * when `seasonNo` is given.
 */
export async function loadHumanLeagues(
	db: Db,
	gameId: number,
	seasonNo?: number,
): Promise<HumanLeague[]> {
	const rows = await db.execute<{
		season_no: number;
		competition_season_id: number;
		league_api_id: number;
	}>(
		sql`select distinct on (gc.season_no) gc.season_no, gc.competition_season_id, cs.league_api_id
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			-- The human's current club: he never changes clubs (no offers or sacking for him yet).
			join dugout_game_coach h on h.game_id = gc.game_id and h.is_human
			where gc.game_id = ${gameId} and gc.stage = 'league'
				and (${seasonNo ?? null}::int is null or gc.season_no = ${seasonNo ?? null}::int)
				and exists (
					select 1 from dugout_fixture f
					where f.competition_season_id = gc.competition_season_id
						and (f.home_club_id = h.club_id or f.away_club_id = h.club_id)
				)
			order by gc.season_no, gc.tier, gc.competition_season_id`,
	);
	return rows.map((r) => ({
		seasonNo: r.season_no,
		competitionSeasonId: r.competition_season_id,
		leagueApiId: r.league_api_id,
	}));
}

/**
 * The human's club, the game's current season and the human's league (with its clubs) in season
 * `seasonNo` (default: the current one); null when the game or that league is missing.
 */
export async function loadSeasonGame(
	db: Db,
	gameId: number,
	seasonNo?: number,
): Promise<SeasonGame | null> {
	const career = await loadCareer(db, gameId);
	if (!career) return null;
	const league =
		seasonNo === undefined || seasonNo === career.seasonNo
			? career.human
			: (await loadHumanLeagues(db, gameId, seasonNo))[0];
	if (!league) return null;
	const clubs = await loadSeasonClubs(db, league.competitionSeasonId);
	return {
		clubId: career.human.clubId,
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
	}>(
		sql`select pm.player_id, p.name as player_name, pm.club_id,
				count(*)::int as rated_apps, sum(pm.rating)::int as rating_sum
			from dugout_game_player_match pm
			join dugout_fixture f on f.id = pm.fixture_id
			join dugout_player p on p.id = pm.player_id
			where pm.game_id = ${gameId} and pm.season_no = ${seasonNo}
				and f.competition_season_id = ${competitionSeasonId}
				and pm.rating is not null
			group by pm.player_id, p.name, pm.club_id`,
	);
	return rows.map((r) => ({
		playerId: r.player_id,
		playerName: r.player_name,
		clubId: r.club_id,
		ratedApps: r.rated_apps,
		ratingTenthsSum: r.rating_sum,
	}));
}
