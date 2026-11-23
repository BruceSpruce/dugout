// The round's DB transactions shared by the match router and `career:smoke`: start (world input,
// startRound, live row), finish and exit. Errors are thrown as AppError; the router maps them to
// tRPC errors.

import type { Db } from "~/import/api-football/load";
import { AppError } from "~/server/app-error";
import type { DbOrTx } from "./load-career";
import {
	claimFinish,
	insertLiveRow,
	loadStartInput,
	updateLiveProgress,
	writeRoundFinish,
} from "./load-match";
import {
	exitMatch,
	finishRound,
	type LiveMatchRow,
	startRound,
} from "./match-flow";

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
	/** World step of the user's match. */
	round: number;
	/** The game's step after the finish (1 after the last step). */
	nextRound: number;
	seasonEnded: boolean;
	/** Matches written (every world match of the row's steps). */
	results: number;
	/** Player states written. */
	states: number;
};

/**
 * The end of the round inside a transaction, shared by finish, exit and settle: conditional
 * takeover of the live row at minute 90, then the results of every world match of the row's steps,
 * player states and the next step (or step 1 of the next season after the last one).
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
	await writeRoundFinish(tx, gameId, finish);
	return {
		round: row.round,
		nextRound: finish.next.round,
		seasonEnded: finish.next.seasonEnded,
		results: finish.results.length,
		states: finish.states.length,
	};
}

/** Exit inside a transaction on a locked live row: AI takeover, clock to 90, end of the round. */
export async function exitInTx(
	tx: DbOrTx,
	gameId: number,
	locked: LiveMatchRow,
): Promise<FinishSummary> {
	const next = exitMatch(locked);
	if (!next.ok) throw AppError.from(next.error);
	await updateLiveProgress(tx, gameId, {
		minute: next.minute,
		changes: next.changes,
	});
	return finishInTx(tx, gameId);
}
