// DB layer for the season summary and game history: thin SQL, the logic lives in season-summary.ts.

import { sql } from "drizzle-orm";

import type { FixtureResult } from "~/engine/club-strength";
import type { Db } from "~/import/api-football/load";
import { loadCareer } from "./load-career";
import { loadSeasonClubs } from "./load-round-screen";
import type { StandingsGoal } from "./standings";

export type SeasonGame = {
	clubId: number;
	seasonNo: number;
	leagueApiId: number;
	/** Competition season of the human's league (the same world plays every season). */
	competitionSeasonId: number;
	clubs: {
		clubId: number;
		name: string;
		code: string | null;
		logoUrl: string | null;
	}[];
};

/** The human's club, the current season and the clubs of the human's league; null when no game. */
export async function loadSeasonGame(
	db: Db,
	gameId: number,
): Promise<SeasonGame | null> {
	const career = await loadCareer(db, gameId);
	if (!career) return null;
	const clubs = await loadSeasonClubs(db, career.human.competitionSeasonId);
	return {
		clubId: career.human.clubId,
		seasonNo: career.seasonNo,
		leagueApiId: career.human.leagueApiId,
		competitionSeasonId: career.human.competitionSeasonId,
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

/** Results of all completed seasons (season_no < the game's current season_no) of one competition season. */
export async function loadCompletedResults(
	db: Db,
	gameId: number,
	currentSeasonNo: number,
	competitionSeasonId: number,
): Promise<(FixtureResult & { seasonNo: number })[]> {
	const rows = await db.execute<{
		season_no: number;
		home_club_id: number;
		away_club_id: number;
		home_goals: number;
		away_goals: number;
	}>(
		sql`select r.season_no, f.home_club_id, f.away_club_id, r.home_goals, r.away_goals
			from dugout_game_result r join dugout_fixture f on f.id = r.fixture_id
			where r.game_id = ${gameId} and r.season_no < ${currentSeasonNo}
				and f.competition_season_id = ${competitionSeasonId}`,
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
