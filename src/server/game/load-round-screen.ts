// DB layer for the round screen and the club list: thin SQL, the logic lives in round-screen.ts.

import { eq, sql } from "drizzle-orm";
import { careerLeagueOf } from "~/engine/career-leagues";
import {
	CALENDAR,
	isSummerPosition,
	lastLeagueStepOf,
	roundAtStep,
} from "~/engine/world-calendar";
import type { Db } from "~/import/api-football/load";
import { type AppErrorData, appError } from "~/server/app-error";
import { gameLiveMatch } from "~/server/db/schema";
import { loadCupMatches } from "./cup";
import { loadPendingDraws } from "./cup-draw-seen";
import { loadCareer } from "./load-career";
import { loadSeasonGoals, loadSeasonRatings } from "./load-season";
import { loadLastPlayoffRound, loadPlayoffMatches } from "./load-transition";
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
		country: string | null;
	}[]
> {
	const rows = await db.execute<{
		club_id: number;
		name: string;
		code: string | null;
		logo_url: string | null;
		country: string | null;
	}>(
		sql`with season_clubs as (
				select home_club_id as club_id from dugout_fixture where competition_season_id = ${competitionSeasonId}
				union
				select away_club_id from dugout_fixture where competition_season_id = ${competitionSeasonId}
			)
			select c.id as club_id, c.name, c.code, c.logo_url, c.country
			from season_clubs sc join dugout_club c on c.id = sc.club_id order by c.name`,
	);
	return rows.map((r) => ({
		clubId: r.club_id,
		name: r.name,
		code: r.code,
		logoUrl: r.logo_url,
		country: r.country,
	}));
}

/** Fixtures of a competition season and their last round. */
export async function loadFixtures(db: Db, competitionSeasonId: number) {
	const rows = await db.execute<{
		id: number;
		round: number;
		kickoff_at: Date;
		home_club_id: number;
		away_club_id: number;
	}>(
		sql`select id, round, kickoff_at, home_club_id, away_club_id from dugout_fixture
			where competition_season_id = ${competitionSeasonId}`,
	);
	const fixtures = rows.map((f) => ({
		fixtureId: f.id,
		round: f.round,
		kickoffAt: new Date(f.kickoff_at),
		homeClubId: f.home_club_id,
		awayClubId: f.away_club_id,
	}));
	return {
		fixtures,
		totalRounds: fixtures.reduce((m, f) => Math.max(m, f.round), 0),
	};
}

/** Game results of one season in one competition season (the game holds the whole world's). */
export async function loadLeagueResults(
	db: Db,
	gameId: number,
	seasonNo: number,
	competitionSeasonId: number,
) {
	const rows = await db.execute<{
		fixture_id: number;
		home_goals: number;
		away_goals: number;
	}>(
		sql`select r.fixture_id, r.home_goals, r.away_goals
			from dugout_game_result r join dugout_fixture f on f.id = r.fixture_id
			where r.game_id = ${gameId} and r.season_no = ${seasonNo}
				and f.competition_season_id = ${competitionSeasonId}`,
	);
	return rows.map((r) => ({
		fixtureId: r.fixture_id,
		homeGoals: r.home_goals,
		awayGoals: r.away_goals,
	}));
}

/** A game result of one fixture of one season with the clubs' names; null when not written. */
async function loadNamedResult(
	db: Db,
	gameId: number,
	seasonNo: number,
	fixtureId: number,
) {
	const [r] = await db.execute<{
		home_name: string;
		away_name: string;
		home_goals: number;
		away_goals: number;
	}>(
		sql`select h.name as home_name, a.name as away_name, r.home_goals, r.away_goals
			from dugout_game_result r
			join dugout_fixture f on f.id = r.fixture_id
			join dugout_club h on h.id = f.home_club_id
			join dugout_club a on a.id = f.away_club_id
			where r.game_id = ${gameId} and r.season_no = ${seasonNo} and r.fixture_id = ${fixtureId}`,
	);
	return r
		? {
				home: r.home_name,
				away: r.away_name,
				homeGoals: r.home_goals,
				awayGoals: r.away_goals,
			}
		: null;
}

/**
 * The round screen input of a game; `competitionSeasonId` picks a league tab other than the
 * user's (one of the game's world competitions of the current season, else `competitionNotInWorld`).
 */
export async function loadRoundScreenInput(
	db: Db,
	gameId: number,
	competitionSeasonId?: number,
): Promise<
	{ ok: true; input: RoundScreenInput } | { ok: false; error: AppErrorData }
> {
	const career = await loadCareer(db, gameId);
	if (!career) return { ok: false, error: appError("gameNotFound") };
	const { human, seasonNo } = career;
	const { country } = careerLeagueOf(human.leagueApiId);
	const viewed =
		competitionSeasonId === undefined ||
		competitionSeasonId === human.competitionSeasonId
			? null
			: career.competitions.find(
					(c) => c.competitionSeasonId === competitionSeasonId,
				);
	if (viewed === undefined) {
		return { ok: false, error: appError("competitionNotInWorld") };
	}
	const clubs = await loadSeasonClubs(db, human.competitionSeasonId);
	const { fixtures, totalRounds } = await loadFixtures(
		db,
		human.competitionSeasonId,
	);
	const resultRows = await loadLeagueResults(
		db,
		gameId,
		seasonNo,
		human.competitionSeasonId,
	);
	const goals = await loadSeasonGoals(
		db,
		gameId,
		seasonNo,
		human.competitionSeasonId,
	);
	const ratings = await loadSeasonRatings(
		db,
		gameId,
		seasonNo,
		human.competitionSeasonId,
	);
	// The play-offs of the season exist from the end of its last league step.
	const playoffs =
		career.playoffs.length > 0
			? await loadPlayoffMatches(db, gameId, seasonNo)
			: { matches: [], clubs: [] };
	// Only the first positions of a later season need to know where the one before ended.
	const previousPlayoffRound =
		seasonNo > 1 && isSummerPosition(career.step)
			? await loadLastPlayoffRound(db, gameId, seasonNo - 1, country)
			: 0;
	const cupMatches =
		career.cup.length > 0 ? await loadCupMatches(db, gameId, seasonNo) : [];
	const pendingDraws =
		cupMatches.length > 0
			? await loadPendingDraws(db, gameId)
			: new Set<string>();
	const view = viewed
		? {
				competitionSeasonId: viewed.competitionSeasonId,
				leagueApiId: viewed.leagueApiId,
				clubs: await loadSeasonClubs(db, viewed.competitionSeasonId),
				...(await loadFixtures(db, viewed.competitionSeasonId)),
				results: await loadLeagueResults(
					db,
					gameId,
					seasonNo,
					viewed.competitionSeasonId,
				),
				goals: await loadSeasonGoals(
					db,
					gameId,
					seasonNo,
					viewed.competitionSeasonId,
				),
				ratings: await loadSeasonRatings(
					db,
					gameId,
					seasonNo,
					viewed.competitionSeasonId,
				),
			}
		: null;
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
	// The live row's result from its own season (it may be the last step of the previous one).
	const liveResult = live
		? await loadNamedResult(db, gameId, live.seasonNo, live.fixtureId)
		: null;

	return {
		ok: true,
		input: {
			clubId: human.clubId,
			coach: { coachId: human.coachId, name: human.name },
			competitionSeasonId: human.competitionSeasonId,
			competitions: career.competitions,
			view,
			seasonNo,
			currentStep: career.step,
			// The human league's current round at the world step (its next match may be steps away).
			// Only the league steps map onto rounds; after them every round is over.
			currentRound:
				career.step > CALENDAR.positionOfLeagueStep(lastLeagueStepOf(country))
					? totalRounds + 1
					: totalRounds > 0
						? roundAtStep(
								CALENDAR.upcomingLeagueStep(career.step),
								totalRounds,
								country,
							)
						: career.step,
			totalRounds,
			leagueApiId: human.leagueApiId,
			clubs,
			fixtures,
			results: resultRows,
			goals,
			ratings,
			playoffs: playoffs.matches,
			playoffClubs: playoffs.clubs,
			previousPlayoffRound,
			cupMatches,
			pendingDraws,
			liveMatch: live
				? {
						status: live.status as LiveStatus,
						seasonNo: live.seasonNo,
						round: live.round,
						fixtureId: live.fixtureId,
						changes: live.changes,
						result: liveResult,
					}
				: null,
		},
	};
}
