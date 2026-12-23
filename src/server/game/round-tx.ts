// The round's DB transactions shared by the match router and `career:smoke`: start (world input,
// startRound, live row), finish, exit, a play-off stage without the user's match, and the idle
// steps of an unemployed human (one position, or up to the next window). Errors are
// thrown as AppError; the router maps them to tRPC errors.

import { sql } from "drizzle-orm";

import type { GoalOutcome } from "~/engine/board-goal";
import type { ClubMove } from "~/engine/season-transition";
import { CALENDAR, isWinterWindowWrite } from "~/engine/world-calendar";

import type { Db } from "~/import/api-football/load";
import { AppError, isAppError } from "~/server/app-error";
import type { DbOrTx } from "~/server/db/types";
import {
	runCoachWindow,
	type WindowHooks,
	type WindowResult,
} from "./coach-market";
import { assertNoPendingOffers, countPendingOffers } from "./coach-offers";
import { applyCoachPoints } from "./coach-ranking";
import { developWorld } from "./development";
import { insertMessage, loadHumanClubId } from "./inbox";
import { lastUserFormation, saveMatchFormation } from "./last-formation";
import {
	claimFinish,
	insertLiveRow,
	loadStartInput,
	lockGamePosition,
	updateLiveProgress,
	writeRoundFinish,
} from "./load-match";
import {
	exitMatch,
	finishRound,
	type GamePosition,
	idleStep,
	type LiveMatchRow,
	type LiveRowLite,
	playStage,
	type RoundFinish,
	startRound,
} from "./match-flow";
import { loadStartGuard, runAiTraining } from "./paid-training";
import { stampTrainingSteps } from "./training";
import { runTransferWindow } from "./transfers";

/**
 * Starts the round: loads the world input, plays the background steps up to the user's match
 * and writes the live row (minute 0). `gameNotFound`, `offersPending` while the human's offers
 * wait for his decision, a startRound code, or `matchInProgress` when a live match already exists.
 * The input is read outside a transaction, so the live row is inserted under the game row lock at
 * the position read: `roundMoved` when the game moved or the human bought a training session in the
 * meantime (the finish would overwrite the session's injuries with the states read before it).
 */
export async function startInDb(
	db: Db,
	gameId: number,
	seed: number,
): Promise<LiveMatchRow> {
	// No lock needed: offers appear only at the end of a step write or a season start.
	await assertNoPendingOffers(db, gameId);
	// Before the world input: a session committed in between fails the start, never the reverse.
	const { humanSessions } = await loadStartGuard(db, gameId);
	const data = await loadStartInput(db, gameId);
	if (!data) throw new AppError("gameNotFound");
	const started = startRound({ ...data, seed });
	if (!started.ok) throw AppError.from(started.error);
	await db.transaction(async (tx) => {
		await lockGamePosition(tx, gameId, {
			seasonNo: data.seasonNo,
			round: data.step,
		});
		const now = await loadStartGuard(tx, gameId);
		// Before the insert, which would wait for the live row of a running finish (its lock order is
		// live -> game, here game -> live: a deadlock).
		if (now.live) throw new AppError("matchInProgress");
		if (now.humanSessions !== humanSessions) throw new AppError("roundMoved");
		if (!(await insertLiveRow(tx, started.row))) {
			throw new AppError("matchInProgress");
		}
	});
	return started.row;
}

export type FinishSummary = {
	/** Season position (CALENDAR) of the user's match, or of the play-off or cup stage played without him. */
	round: number;
	/** The game's step after the finish (CALENDAR.SEASON_END_POSITION after the final). */
	nextRound: number;
	/** Matches written (every match of the steps played). */
	results: number;
	/** Player states written. */
	states: number;
	/** The winter coach window, when this write ran it. */
	coachWindow: WindowResult | null;
	/** Players who changed club in the winter transfer window (0 when this write ran none). */
	transfers: number;
};

/**
 * The season-end message from the human's evaluated season row (the one he finished with); no row
 * (a career from before the board goals) writes nothing.
 */
async function writeSeasonEndMessage(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<void> {
	const clubId = await loadHumanClubId(tx, gameId);
	if (clubId === null) return;
	const [row] = await tx.execute<{
		tier: number;
		final_place: number | null;
		outcome: GoalOutcome | null;
		move: ClubMove["kind"] | null;
	}>(
		sql`select gc.tier, s.final_place, s.outcome, s.move
			from dugout_game_coach h
			join dugout_game_coach_season s
				on s.game_id = h.game_id and s.coach_id = h.id
					and s.season_no = ${seasonNo} and s.left_position is null
			join dugout_game_competition gc
				on gc.game_id = s.game_id and gc.season_no = s.season_no and gc.stage = 'league'
			join dugout_competition_season cs
				on cs.id = gc.competition_season_id and cs.league_api_id = s.league_api_id
			where h.game_id = ${gameId} and h.is_human`,
	);
	if (!row) return;
	await insertMessage(tx, gameId, {
		kind: "seasonEnd",
		seasonNo,
		position: CALENDAR.SEASON_END_POSITION,
		params: {
			clubId,
			tier: row.tier,
			place: row.final_place,
			outcome: row.outcome,
			move: row.move,
		},
	});
}

/**
 * The writes of a played step inside its transaction. The first statement locks the game row and
 * checks its position (`roundMoved` when another write of the step won, or on a repeat); finish,
 * exit and settle reach it holding the live row, playStage holds nothing, so every path takes the
 * locks in one order (live -> game). With the lock held, `offersPending` while the human's offers
 * of a window wait for his decision (checked before this write's own window can add offers). Then the step (writeRoundFinish keeps its own position guard
 * as a second line), the training focus of its league steps, the coach points, the paid training of
 * the AI coaches, the winter coach window and then the transfer window when the write leaves their
 * position, and with the move to CALENDAR.SEASON_END_POSITION the development of the world.
 */
async function writeStep(
	tx: DbOrTx,
	gameId: number,
	round: number,
	finish: RoundFinish,
	hooks: WindowHooks = {},
): Promise<FinishSummary> {
	await lockGamePosition(tx, gameId, finish.from);
	await assertNoPendingOffers(tx, gameId);
	await writeRoundFinish(tx, gameId, finish);
	await stampTrainingSteps(tx, gameId, finish.from, finish.next);
	await applyCoachPoints(tx, gameId, finish);
	await runAiTraining(tx, gameId, finish);
	// The winter coach window: the write whose range contains the last league step before it.
	const coachWindow = isWinterWindowWrite(finish.from.round, finish.next.round)
		? await runCoachWindow(tx, gameId, finish.from.seasonNo, "winter", {
				position: finish.next.round,
				...hooks,
			})
		: null;
	if (coachWindow !== null && coachWindow.sacked.length > 0) {
		await insertMessage(tx, gameId, {
			kind: "coachWindow",
			seasonNo: finish.from.seasonNo,
			position: finish.next.round,
			params: {
				window: "winter",
				sacked: coachWindow.sacked.length,
				hired: coachWindow.hires.length,
			},
		});
	}
	// The transfers of the same window, with the coaches and balances it left.
	const transfers =
		coachWindow === null
			? []
			: await runTransferWindow(
					tx,
					gameId,
					finish.from.seasonNo,
					"winter",
					finish.next.round,
				);
	if (finish.next.round === CALENDAR.SEASON_END_POSITION) {
		await writeSeasonEndMessage(tx, gameId, finish.from.seasonNo);
		await developWorld(tx, gameId, finish.from.seasonNo);
	}
	return {
		round,
		nextRound: finish.next.round,
		results: finish.results.length,
		states: finish.states.length,
		coachWindow,
		transfers: transfers.length,
	};
}

/**
 * The end of the round inside a transaction, shared by finish, exit and settle: conditional
 * takeover of the live row at the end of the match, then the results of every match of the row's
 * steps, player states and the next step (with the play-off matches it needs), then the coach
 * points and the ranking, and the user's last formation change of the match (saveMatchFormation).
 * The live row is taken first (claimFinish), the game row in writeStep.
 * `noMatchToFinish`, `matchStillRunning` or `roundMoved` (the transaction must roll back).
 */
export async function finishInTx(
	tx: DbOrTx,
	gameId: number,
	hooks: WindowHooks = {},
): Promise<FinishSummary> {
	const row = await claimFinish(tx, gameId);
	if (!row) throw new AppError("noMatchToFinish");
	const finish = finishRound(row);
	if (!finish.ok) throw AppError.from(finish.error);
	const summary = await writeStep(tx, gameId, row.round, finish, hooks);
	// The user's last formation change of the match becomes the default of his next match.
	const formation = lastUserFormation(row.changes);
	const userSide = row.setup.userSide;
	if (formation !== null && userSide !== null) {
		await saveMatchFormation(tx, gameId, row.setup[userSide].clubId, formation);
	}
	return summary;
}

/**
 * A play-off or cup stage without the user's match: loads the world input, plays every match of
 * the stage at the game's step and writes them in one transaction, without a live row. `gameNotFound`, a
 * playStage code, or `roundMoved` when the position is not `expected` (the one the caller saw) or
 * moved since the input was read (the game row lock in writeStep is the transaction's first
 * statement, so a concurrent write of the same stage waits and then gets `roundMoved`).
 */
export async function playStageInDb(
	db: Db,
	gameId: number,
	seed: number,
	expected?: GamePosition,
	hooks: WindowHooks = {},
): Promise<FinishSummary> {
	const data = await loadStartInput(db, gameId);
	if (!data) throw new AppError("gameNotFound");
	const played = playStage({ ...data, seed }, expected);
	if (!played.ok) throw AppError.from(played.error);
	return db.transaction((tx) =>
		writeStep(tx, gameId, data.step, played, hooks),
	);
}

/**
 * One position played in the background while the human has no club (idleStep), written through
 * writeStep in one transaction (coach points, the winter window, development and the season end
 * as after any step). `gameNotFound`, `offersPending` while his offers wait (checked before the
 * simulation, and again under the game row lock), an idleStep code (`employed`, `seasonOver`,
 * `roundMoved` when `expected` is no longer the game's position), or `roundMoved` from writeStep.
 */
export async function idleStepInDb(
	db: Db,
	gameId: number,
	seed: number,
	expected?: GamePosition,
): Promise<FinishSummary> {
	await assertNoPendingOffers(db, gameId);
	const data = await loadStartInput(db, gameId);
	if (!data) throw new AppError("gameNotFound");
	const played = idleStep({ ...data, seed }, expected);
	if (!played.ok) throw AppError.from(played.error);
	return db.transaction((tx) => writeStep(tx, gameId, data.step, played));
}

/**
 * Idle steps (idleStepInDb, each in its own transaction) until the human has offers waiting (a
 * coach window gave them) or the game reaches CALENDAR.SEASON_END_POSITION (the summer window runs
 * when the next season starts). Returns the number of positions played (0 at the season end).
 * `employed` when the human has a club, `offersPending` when offers already wait, `gameNotFound`.
 */
export async function skipToWindowInDb(
	db: Db,
	gameId: number,
	seed: () => number,
): Promise<number> {
	await assertNoPendingOffers(db, gameId);
	let steps = 0;
	for (;;) {
		const data = await loadStartInput(db, gameId);
		if (!data) throw new AppError("gameNotFound");
		if (data.clubId !== null) throw new AppError("employed");
		if (data.step >= CALENDAR.SEASON_END_POSITION) return steps;
		const played = idleStep(
			{ ...data, seed: seed() },
			{
				seasonNo: data.seasonNo,
				round: data.step,
			},
		);
		if (!played.ok) throw AppError.from(played.error);
		await db.transaction((tx) => writeStep(tx, gameId, data.step, played));
		steps += 1;
		if ((await countPendingOffers(db, gameId)) > 0) return steps;
	}
}

/** Exit inside a transaction on a locked live row: AI takeover, clock to the end of the match, end of the round. */
export async function exitInTx(
	tx: DbOrTx,
	gameId: number,
	locked: LiveRowLite,
	hooks: WindowHooks = {},
): Promise<FinishSummary> {
	const next = exitMatch(locked);
	if (!next.ok) throw AppError.from(next.error);
	await updateLiveProgress(tx, gameId, {
		minute: next.minute,
		changes: next.changes,
	});
	return finishInTx(tx, gameId, hooks);
}

/**
 * Deletes the game's live row only when it is stale: the game's position is no longer the one the
 * row started from (season_no and current_round = background.fromStep, the guard of
 * writeRoundFinish). A valid row never matches. Returns whether a row was deleted.
 */
export async function dropStaleLiveRow(
	db: DbOrTx,
	gameId: number,
): Promise<boolean> {
	const deleted = await db.execute(
		sql`delete from dugout_game_live_match l
			where l.game_id = ${gameId}
				and not exists (
					select 1 from dugout_game g
					where g.id = l.game_id and g.season_no = l.season_no
						and g.current_round = (l.background->>'fromStep')::int
				)
			returning l.game_id`,
	);
	return deleted.length > 0;
}

/**
 * Runs a finish/exit/settle transaction. On `roundMoved` the transaction has rolled back, so the
 * live row would fail the same way forever; the stale row is deleted in a separate transaction
 * (its results were never written) and the error is rethrown.
 */
export async function dropStaleRowOnRoundMoved<T>(
	db: Db,
	gameId: number,
	f: () => Promise<T>,
): Promise<T> {
	try {
		return await f();
	} catch (e) {
		if (isAppError(e, "roundMoved")) {
			await db.transaction((tx) => dropStaleLiveRow(tx, gameId));
		}
		throw e;
	}
}
