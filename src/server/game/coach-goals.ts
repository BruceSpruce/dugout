// DB layer of the board objective: the goals of a season for every coaching seat, written in the
// transaction that creates the season (createCareer, startSeason). seasonGoalRows is pure; the
// rules are in ~/engine/board-goal.ts.

import { sql } from "drizzle-orm";

import type { PlayerAttributes } from "~/engine/attributes";
import {
	expectedPlaces,
	type GoalId,
	type GoalOutcome,
	goalFor,
	squadScore,
} from "~/engine/board-goal";
import { deriveSeed } from "~/engine/live-match";
import { gameCoachSeason } from "~/server/db/schema";
import type { DbOrTx } from "./load-career";

/** Key of the squad luck, apart from the league ids and the key of the pool-group draw. */
const GOAL_KEY = 0x60a1;

/** Seed of the squad luck in season `seasonNo` (the same on every retry). */
export const goalSeed = (gameId: number, seasonNo: number): number =>
	deriveSeed(gameId, seasonNo, GOAL_KEY);

export type SeasonGoalsInput = {
	/** Clubs of every league of the season, by league api id. */
	leagues: Record<number, number[]>;
	/** Last year's place of every club in its league of the season. */
	previousPlaces: Map<number, number>;
	/** Minutes per player that pick the most used eleven (no entry = 0). */
	minutes: Map<number, number>;
	/** Squad of every club (loadWorldSquads). */
	squads: Map<number, PlayerAttributes[]>;
};

/** An evaluated goal of a coach's season before. */
export type PreviousGoal = {
	leagueApiId: number;
	goal: GoalId;
	outcome: GoalOutcome;
};

export type SeasonGoalRow = {
	coachId: number;
	leagueApiId: number;
	expectedPlace: number;
	goal: GoalId;
	extraGoal: GoalId;
};

/** Minutes per player as his squad carries them (the import): what season 1 uses. */
export function squadMinutes(
	squads: Map<number, PlayerAttributes[]>,
): Map<number, number> {
	return new Map(
		[...squads.values()].flatMap((squad) =>
			squad.map((p): [number, number] => [p.playerId, p.minutes]),
		),
	);
}

/**
 * One row per seat whose club is in a league of the season: the expected place of the club in that
 * league (expectedPlaces over all its clubs) and the goals from it and from the coach's season
 * before (`previousGoals` by coach id). Throws for a club without a place of the year before.
 */
export function seasonGoalRows(
	input: SeasonGoalsInput & {
		seed: number;
		seats: { coachId: number; clubId: number }[];
		previousGoals: Map<number, PreviousGoal>;
	},
): SeasonGoalRow[] {
	const coachOf = new Map(input.seats.map((s) => [s.clubId, s.coachId]));
	return Object.entries(input.leagues).flatMap(([key, clubIds]) => {
		const leagueApiId = Number(key);
		const places = expectedPlaces({
			clubs: clubIds.map((clubId) => {
				const previousPlace = input.previousPlaces.get(clubId);
				if (previousPlace === undefined) {
					throw new Error(`coach-goals: club ${clubId} has no previous place`);
				}
				return {
					clubId,
					score: squadScore(input.squads.get(clubId) ?? [], input.minutes),
					previousPlace,
				};
			}),
			seed: input.seed,
		});
		return [...places].flatMap(([clubId, expectedPlace]) => {
			const coachId = coachOf.get(clubId);
			if (coachId === undefined) return [];
			return [
				{
					coachId,
					leagueApiId,
					expectedPlace,
					...goalFor({
						leagueApiId,
						expectedPlace,
						previous: input.previousGoals.get(coachId),
					}),
				},
			];
		});
	});
}

/** Minutes per player over the appearances of one season of a game (league and play-offs). */
export async function loadSeasonMinutes(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<Map<number, number>> {
	const rows = await db.execute<{ player_id: number; minutes: number }>(
		sql`select player_id, sum(minutes)::int as minutes from dugout_game_player_match
			where game_id = ${gameId} and season_no = ${seasonNo}
			group by player_id`,
	);
	return new Map(rows.map((r) => [r.player_id, Number(r.minutes)]));
}

/**
 * Writes the goals of season `seasonNo`, one row per coaching seat of a club in a league of the
 * season, from the input and the evaluated goals of the season before. Rows that exist already are
 * left alone.
 */
export async function assignSeasonGoals(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	input: SeasonGoalsInput,
): Promise<void> {
	const seats = await tx.execute<{ coach_id: number; club_id: number }>(
		sql`select id as coach_id, club_id from dugout_game_coach where game_id = ${gameId}`,
	);
	// A goal that is not evaluated does not count as the season before.
	const previous = await tx.execute<{
		coach_id: number;
		league_api_id: number;
		goal: GoalId;
		outcome: GoalOutcome;
	}>(
		sql`select coach_id, league_api_id, goal, outcome from dugout_game_coach_season
			where game_id = ${gameId} and season_no = ${seasonNo - 1} and outcome is not null`,
	);
	const rows = seasonGoalRows({
		...input,
		seed: goalSeed(gameId, seasonNo),
		seats: seats.map((s) => ({ coachId: s.coach_id, clubId: s.club_id })),
		previousGoals: new Map(
			previous.map((r) => [
				r.coach_id,
				{ leagueApiId: r.league_api_id, goal: r.goal, outcome: r.outcome },
			]),
		),
	});
	if (rows.length === 0) return;
	await tx
		.insert(gameCoachSeason)
		.values(rows.map((r) => ({ gameId, seasonNo, ...r })))
		.onConflictDoNothing({
			target: [
				gameCoachSeason.gameId,
				gameCoachSeason.seasonNo,
				gameCoachSeason.coachId,
			],
		});
}
