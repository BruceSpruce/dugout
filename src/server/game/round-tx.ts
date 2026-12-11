// The round's DB transactions shared by the match router and `career:smoke`: start (world input,
// startRound, live row), finish, exit and a play-off stage without the user's match. Errors are
// thrown as AppError; the router maps them to tRPC errors.

import { sql } from "drizzle-orm";

import { CALENDAR, isWinterWindowWrite } from "~/engine/world-calendar";

import type { Db } from "~/import/api-football/load";
import { AppError, isAppError } from "~/server/app-error";
import type { DbOrTx } from "~/server/db/types";
import { runCoachWindow, type WindowResult } from "./coach-market";
import { applyCoachPoints } from "./coach-ranking";
import { developWorld } from "./development";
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
	type LiveMatchRow,
	type LiveRowLite,
	playStage,
	type RoundFinish,
	startRound,
} from "./match-flow";
import { stampTrainingSteps } from "./training";

/**
 * Starts the round: loads the world input, plays the background steps up to the user's match
 * and writes the live row (minute 0). `gameNotFound`, a startRound code, or `matchInProgress`
 * when a live match already exists.
 */
export async function startInDb(
	db: Db,
	gameId: number,
	seed: number,
): Promise<LiveMatchRow> {
	const data = await loadStartInput(db, gameId);
	if (!data) throw new AppError("gameNotFound");
	const started = startRound({ ...data, seed });
	if (!started.ok) throw AppError.from(started.error);
	if (!(await insertLiveRow(db, started.row))) {
		throw new AppError("matchInProgress");
	}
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
};

/**
 * The writes of a played step inside its transaction. The first statement locks the game row and
 * checks its position (`roundMoved` when another write of the step won, or on a repeat); finish,
 * exit and settle reach it holding the live row, playStage holds nothing, so every path takes the
 * locks in one order (live -> game). Then the step (writeRoundFinish keeps its own position guard
 * as a second line), the training focus of its league steps, the coach points, the winter
 * coach window when the write leaves its position, and with the move to
 * CALENDAR.SEASON_END_POSITION the development of the world.
 */
async function writeStep(
	tx: DbOrTx,
	gameId: number,
	round: number,
	finish: RoundFinish,
): Promise<FinishSummary> {
	await lockGamePosition(tx, gameId, finish.from);
	await writeRoundFinish(tx, gameId, finish);
	await stampTrainingSteps(tx, gameId, finish.from, finish.next);
	await applyCoachPoints(tx, gameId, finish);
	// The winter coach window: the write whose range contains the last league step before it.
	const coachWindow = isWinterWindowWrite(finish.from.round, finish.next.round)
		? await runCoachWindow(tx, gameId, finish.from.seasonNo, "winter", {
				position: finish.next.round,
			})
		: null;
	if (finish.next.round === CALENDAR.SEASON_END_POSITION) {
		await developWorld(tx, gameId, finish.from.seasonNo);
	}
	return {
		round,
		nextRound: finish.next.round,
		results: finish.results.length,
		states: finish.states.length,
		coachWindow,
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
): Promise<FinishSummary> {
	const row = await claimFinish(tx, gameId);
	if (!row) throw new AppError("noMatchToFinish");
	const finish = finishRound(row);
	if (!finish.ok) throw AppError.from(finish.error);
	const summary = await writeStep(tx, gameId, row.round, finish);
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
): Promise<FinishSummary> {
	const data = await loadStartInput(db, gameId);
	if (!data) throw new AppError("gameNotFound");
	const played = playStage({ ...data, seed }, expected);
	if (!played.ok) throw AppError.from(played.error);
	return db.transaction((tx) => writeStep(tx, gameId, data.step, played));
}

/** Exit inside a transaction on a locked live row: AI takeover, clock to the end of the match, end of the round. */
export async function exitInTx(
	tx: DbOrTx,
	gameId: number,
	locked: LiveRowLite,
): Promise<FinishSummary> {
	const next = exitMatch(locked);
	if (!next.ok) throw AppError.from(next.error);
	await updateLiveProgress(tx, gameId, {
		minute: next.minute,
		changes: next.changes,
	});
	return finishInTx(tx, gameId);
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
