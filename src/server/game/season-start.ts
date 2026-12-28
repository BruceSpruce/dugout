// "Start season N+1": from a finished season (position CALENDAR.SEASON_END_POSITION) the leagues after promotion
// and relegation, their competitions and schedules of the game, the retirements and academy players
// (generations.ts), the summer coach and transfer windows, fresh fitness and card counts, the coaches'
// goals and the Community Shield, in one transaction guarded by the game's position. The new season
// starts at one position (seasonStartOf): its windows, messages and spells hold it. newSeasonPlans is
// pure; the rest is the DB layer.

import { sql } from "drizzle-orm";

import { previousPlacesAfterMoves } from "~/engine/board-goal";
import { byCareerLeague } from "~/engine/career-leagues";
import { seasonFixtures } from "~/engine/schedule";
import type { Transition } from "~/engine/season-transition";
import { CALENDAR } from "~/engine/world-calendar";
import type { Db } from "~/import/api-football/load";
import { careerTierOf } from "~/import/world/england";
import { AppError } from "~/server/app-error";
import type { DbOrTx } from "~/server/db/types";
import { assignSeasonGoals, loadSeasonMinutes } from "./coach-goals";
import {
	runCoachWindow,
	type WindowHooks,
	type WindowResult,
} from "./coach-market";
import { assertNoPendingOffers } from "./coach-offers";
import { createSeasonOpener, type SuperCupHook, seasonStartOf } from "./cup";
import { runGenerations } from "./generations";
import { insertMessage } from "./inbox";
import { loadWorldSquads } from "./load-career";
import {
	type GameCompetitionPlan,
	insertGameCompetitions,
	loadLeagueTemplates,
	loadSeasonOutcome,
} from "./load-transition";
import { runTransferWindow, type TransferHooks } from "./transfers";
import {
	blamelessRelegations,
	leagueSourceKey,
	scheduleSeed,
	transitionSeed,
	worldTransitionOf,
} from "./transition";

/**
 * The leagues of season `seasonNo` of a game with their fixtures (a double round-robin per
 * league, seeded by game, season and league), from the transition of the season before; in the order
 * of the career leagues.
 */
export function newSeasonPlans(
	gameId: number,
	seasonNo: number,
	leagues: Transition["leagues"],
): GameCompetitionPlan[] {
	return byCareerLeague(leagues).map(([leagueApiId, clubIds]) => ({
		leagueApiId,
		tier: careerTierOf(leagueApiId),
		seasonNo,
		stage: "league",
		matches: seasonFixtures(
			clubIds,
			scheduleSeed(gameId, seasonNo, leagueApiId),
			seasonNo,
		).map((m) => ({
			...m,
			sourceKey: leagueSourceKey(gameId, seasonNo, leagueApiId, m),
		})),
	}));
}

export type SeasonStart = {
	/** The season that starts. */
	seasonNo: number;
	/** League fixtures created for it. */
	fixtures: number;
	/** Players who ended their careers and academy players who joined, all clubs together. */
	retired: number;
	joined: number;
	/** The summer coach window. */
	coachWindow: WindowResult;
	/** Players who changed club in the summer transfer window. */
	transfers: number;
};

/** Test hooks of a season start, for career:smoke only (the router never passes them). */
export type SeasonStartHooks = WindowHooks & TransferHooks & SuperCupHook;

/**
 * startSeason inside a transaction. `gameNotFound`; `offersPending` while the human's offers wait
 * for his decision; `roundMoved` when the game is not at the end
 * of a season (also on a repeated call after a successful one), or the finished season is not
 * `expectedSeasonNo` (the one the caller saw). `hooks` are test hooks of the two windows and the
 * super cups (career:smoke); the router never passes them.
 */
export async function startSeasonInTx(
	tx: DbOrTx,
	gameId: number,
	expectedSeasonNo?: number,
	hooks: SeasonStartHooks = {},
): Promise<SeasonStart> {
	// The row lock makes a concurrent call wait and then see the new position.
	const [at] = await tx.execute<{ season_no: number; current_round: number }>(
		sql`select season_no, current_round from dugout_game where id = ${gameId} for update`,
	);
	if (!at) throw new AppError("gameNotFound");
	if (
		at.current_round !== CALENDAR.SEASON_END_POSITION ||
		(expectedSeasonNo !== undefined && at.season_no !== expectedSeasonNo)
	) {
		throw new AppError("roundMoved");
	}
	await assertNoPendingOffers(tx, gameId);
	const finished = at.season_no;
	const next = finished + 1;
	const start = seasonStartOf(hooks);

	const transition = worldTransitionOf(
		await loadSeasonOutcome(tx, gameId, finished),
		transitionSeed(gameId, finished),
	);
	const { tables, leagues, moves } = transition;
	const blameless = blamelessRelegations(transition);
	const plans = newSeasonPlans(gameId, next, leagues);
	await insertGameCompetitions(
		tx,
		gameId,
		await loadLeagueTemplates(tx, gameId),
		plans,
	);
	// Before the windows: they see the squads of the new season, and the message goes to the human of
	// the club he led until now.
	const generations = await runGenerations(tx, gameId, next, start);
	// The summer coach window: after promotion and relegation (the new season's competitions
	// exist), before the goals, so the hired coaches get the new season's rows.
	const coachWindow = await runCoachWindow(tx, gameId, next, "summer", {
		position: start,
		relegated: new Set(
			moves
				.filter((m) => m.kind === "relegated" && !blameless.has(m.clubId))
				.map((m) => m.clubId),
		),
		forceSackHuman: hooks.forceSackHuman,
		forceOfferFrom: hooks.forceOfferFrom,
	});
	if (coachWindow.sacked.length > 0) {
		await insertMessage(tx, gameId, {
			kind: "coachWindow",
			seasonNo: next,
			position: start,
			params: {
				window: "summer",
				sacked: coachWindow.sacked.length,
				hired: coachWindow.hires.length,
			},
		});
	}
	// The transfers of the same window: with the coaches it left, before the goals (the expected
	// places must see the new squads). Injuries carry over to the new season, so the stored states
	// are the ones it starts with.
	const transfers = await runTransferWindow(
		tx,
		gameId,
		next,
		"summer",
		start,
		hooks,
	);
	// The promotions and relegations belong to the finished season.
	await insertMessage(tx, gameId, {
		kind: "worldMoves",
		seasonNo: finished,
		position: CALENDAR.SEASON_END_POSITION,
		params: {
			promoted: moves.filter(
				(m) => m.kind === "promoted" || m.kind === "playoff",
			).length,
			relegated: moves.filter((m) => m.kind === "relegated").length,
		},
	});
	// Injuries, bans and form carry over to the new season.
	await tx.execute(
		sql`update dugout_game_player_state set fitness = 100, yellow_count = 0
			where game_id = ${gameId}`,
	);
	// From the tables and appearances of the finished season, before the position moves on. Clubs
	// held by the human's offers have no coach yet: their goals go on the offer rows, for the coach
	// who takes the club at the decision.
	const heldGoals = await assignSeasonGoals(tx, gameId, next, {
		leagues,
		previousPlaces: previousPlacesAfterMoves({
			leagues,
			tables,
			moves,
		}),
		minutes: await loadSeasonMinutes(tx, gameId, finished),
		squads: await loadWorldSquads(tx, gameId),
		heldClubIds: new Set(
			coachWindow.offers
				.filter((o) => o.kind === "vacancy")
				.map((o) => o.clubId),
		),
	});
	for (const h of heldGoals) {
		await tx.execute(
			sql`update dugout_game_coach_offer
				set expected_place = ${h.expectedPlace}, goal = ${h.goal}, extra_goal = ${h.extraGoal}
				where game_id = ${gameId} and season_no = ${next} and "window" = 'summer'
					and club_id = ${h.clubId}`,
		);
	}
	const advanced = await tx.execute(
		sql`update dugout_game set season_no = ${next}, current_round = ${start}
			where id = ${gameId} and season_no = ${finished}
				and current_round = ${CALENDAR.SEASON_END_POSITION}
			returning id`,
	);
	if (advanced.length === 0) {
		// Throwing rolls back the whole transaction.
		throw new AppError("roundMoved");
	}
	await createSeasonOpener(tx, gameId, next, start, tables);
	return {
		seasonNo: next,
		fixtures: plans.reduce((n, p) => n + p.matches.length, 0),
		...generations,
		coachWindow,
		transfers: transfers.length,
	};
}

export const startSeason = (
	db: Db,
	gameId: number,
	expectedSeasonNo?: number,
	hooks: SeasonStartHooks = {},
): Promise<SeasonStart> =>
	db.transaction((tx) => startSeasonInTx(tx, gameId, expectedSeasonNo, hooks));
