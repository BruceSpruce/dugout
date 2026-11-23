// DB layer for the round screen and the club list: thin SQL, the logic lives in round-screen.ts.

import { and, eq, sql } from "drizzle-orm";
import { roundAtStep } from "~/engine/world-calendar";
import type { Db } from "~/import/api-football/load";
import { gameLiveMatch, gameResult } from "~/server/db/schema";
import { loadCareer } from "./load-career";
import { loadSeasonGoals } from "./load-season";
import type { LiveStatus } from "./match-flow";
import type { RoundScreenInput } from "./round-screen";

/** Clubs appearing in the fixtures of a season, alphabetical. */
export async function loadSeasonClubs(
	db: Db,
	competitionSeasonId: number,
): Promise<
	{
		clubId: number;
		name: string;
		code: string | null;
		logoUrl: string | null;
	}[]
> {
	const rows = await db.execute<{
		club_id: number;
		name: string;
		code: string | null;
		logo_url: string | null;
	}>(
		sql`with season_clubs as (
				select home_club_id as club_id from dugout_fixture where competition_season_id = ${competitionSeasonId}
				union
				select away_club_id from dugout_fixture where competition_season_id = ${competitionSeasonId}
			)
			select c.id as club_id, c.name, c.code, c.logo_url
			from season_clubs sc join dugout_club c on c.id = sc.club_id order by c.name`,
	);
	return rows.map((r) => ({
		clubId: r.club_id,
		name: r.name,
		code: r.code,
		logoUrl: r.logo_url,
	}));
}

/** Null when the game does not exist. */
export async function loadRoundScreenInput(
	db: Db,
	gameId: number,
): Promise<RoundScreenInput | null> {
	const career = await loadCareer(db, gameId);
	if (!career) return null;
	const { human, seasonNo } = career;
	const clubs = await loadSeasonClubs(db, human.competitionSeasonId);
	const fixtureRows = await db.execute<{
		id: number;
		round: number;
		kickoff_at: Date;
		home_club_id: number;
		away_club_id: number;
	}>(
		sql`select id, round, kickoff_at, home_club_id, away_club_id from dugout_fixture
			where competition_season_id = ${human.competitionSeasonId}`,
	);
	// Results of the human's league only: the game holds the results of the whole world.
	const resultsOf = (season: number) =>
		db.execute<{
			fixture_id: number;
			home_goals: number;
			away_goals: number;
		}>(
			sql`select r.fixture_id, r.home_goals, r.away_goals
				from dugout_game_result r join dugout_fixture f on f.id = r.fixture_id
				where r.game_id = ${gameId} and r.season_no = ${season}
					and f.competition_season_id = ${human.competitionSeasonId}`,
		);
	const resultRows = await resultsOf(seasonNo);
	const goals = await loadSeasonGoals(
		db,
		gameId,
		seasonNo,
		human.competitionSeasonId,
	);
	// The season just completed, only in world step 1 of the new one (round-screen tile).
	const previousRows =
		seasonNo > 1 && career.step === 1 && resultRows.length === 0
			? await resultsOf(seasonNo - 1)
			: [];
	const [live] = await db
		.select({
			status: gameLiveMatch.status,
			seasonNo: gameLiveMatch.seasonNo,
			round: gameLiveMatch.round,
			fixtureId: gameLiveMatch.fixtureId,
			changes: gameLiveMatch.changes,
		})
		.from(gameLiveMatch)
		.where(eq(gameLiveMatch.gameId, gameId));
	// The live row's result from its own season (it may be the last round of the previous one).
	const [liveResult] = live
		? await db
				.select({
					homeGoals: gameResult.homeGoals,
					awayGoals: gameResult.awayGoals,
				})
				.from(gameResult)
				.where(
					and(
						eq(gameResult.gameId, gameId),
						eq(gameResult.seasonNo, live.seasonNo),
						eq(gameResult.fixtureId, live.fixtureId),
					),
				)
		: [];

	const totalRounds = fixtureRows.reduce((m, f) => Math.max(m, f.round), 0);
	return {
		clubId: human.clubId,
		seasonNo,
		currentStep: career.step,
		// The human league's current round at the world step (its next match may be steps away).
		currentRound:
			totalRounds > 0 ? roundAtStep(career.step, totalRounds) : career.step,
		totalRounds,
		leagueApiId: human.leagueApiId,
		clubs,
		fixtures: fixtureRows.map((f) => ({
			fixtureId: f.id,
			round: f.round,
			kickoffAt: new Date(f.kickoff_at),
			homeClubId: f.home_club_id,
			awayClubId: f.away_club_id,
		})),
		results: resultRows.map((r) => ({
			fixtureId: r.fixture_id,
			homeGoals: r.home_goals,
			awayGoals: r.away_goals,
		})),
		goals,
		previousSeasonResults: previousRows.map((r) => ({
			fixtureId: r.fixture_id,
			homeGoals: r.home_goals,
			awayGoals: r.away_goals,
		})),
		liveMatch: live
			? {
					status: live.status as LiveStatus,
					seasonNo: live.seasonNo,
					round: live.round,
					fixtureId: live.fixtureId,
					changes: live.changes,
					result: liveResult ?? null,
				}
			: null,
	};
}
