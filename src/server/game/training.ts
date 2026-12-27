// Training focus of the user's club (S-07, PRD ad 12): game.training_focus is the current choice;
// every written world league position (CALENDAR.leagueStepOf) stamps it into dugout_game_training_step, and the development at
// the end of the season counts the share of steps per focus. Pure helpers plus thin SQL.

import { eq, sql } from "drizzle-orm";

import {
	TRAINING_FOCUS_IDS,
	type TrainingFocus,
} from "~/engine/player-development";
import { CALENDAR, WORLD_STEPS } from "~/engine/world-calendar";
import { game } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import type { GamePosition } from "./match-flow";

/** Whether `value` is one of TRAINING_FOCUS_IDS. */
export function isTrainingFocus(value: unknown): value is TrainingFocus {
	return (
		typeof value === "string" &&
		(TRAINING_FOCUS_IDS as readonly string[]).includes(value)
	);
}

/**
 * League positions a write covers: the positions [from.round, next.round - 1] at which a league
 * step of the world is played (CALENDAR.leagueStepOf; one write can play several league steps, and a step
 * without matches still counts). Empty for play-off writes.
 */
export function leagueStepsOf(
	from: GamePosition,
	next: GamePosition,
): number[] {
	const first = Math.max(1, from.round);
	const last = next.round - 1;
	const steps: number[] = [];
	for (let p = first; p <= last; p++) {
		if (CALENDAR.leagueStepOf(p) !== null) steps.push(p);
	}
	return steps;
}

/**
 * Share of the season's league steps per focus from the ledger rows; steps without a row count as
 * balanced. Unknown focus values count as balanced too.
 */
export function focusShares(
	rows: { focus: string }[],
	leagueSteps: number = WORLD_STEPS,
): Partial<Record<TrainingFocus, number>> {
	if (leagueSteps <= 0) return { balanced: 1 };
	const counts = new Map<TrainingFocus, number>();
	let known = 0;
	for (const r of rows) {
		if (!isTrainingFocus(r.focus) || r.focus === "balanced") continue;
		counts.set(r.focus, (counts.get(r.focus) ?? 0) + 1);
		known++;
	}
	const shares: Partial<Record<TrainingFocus, number>> = {};
	for (const [focus, n] of counts) shares[focus] = n / leagueSteps;
	shares.balanced = Math.max(0, leagueSteps - known) / leagueSteps;
	return shares;
}

/** The game's current training focus; null when there is no such game. */
export async function loadTrainingFocus(
	db: DbOrTx,
	gameId: number,
): Promise<TrainingFocus | null> {
	const [row] = await db
		.select({ focus: game.trainingFocus })
		.from(game)
		.where(eq(game.id, gameId));
	if (!row) return null;
	return isTrainingFocus(row.focus) ? row.focus : "balanced";
}

/** Sets the game's training focus; false when there is no such game. */
export async function saveTrainingFocus(
	db: DbOrTx,
	gameId: number,
	focus: TrainingFocus,
): Promise<boolean> {
	const rows = await db
		.update(game)
		.set({ trainingFocus: focus })
		.where(eq(game.id, gameId))
		.returning({ id: game.id });
	return rows.length > 0;
}

/**
 * Stamps the game's current focus on every league step of a write (leagueStepsOf), keeping steps
 * already stamped. Run inside the step's transaction, after the position guard.
 */
export async function stampTrainingSteps(
	tx: DbOrTx,
	gameId: number,
	from: GamePosition,
	next: GamePosition,
): Promise<void> {
	const steps = leagueStepsOf(from, next);
	const first = steps[0];
	const last = steps[steps.length - 1];
	if (first === undefined || last === undefined) return;
	await tx.execute(
		sql`insert into dugout_game_training_step (game_id, season_no, step, focus)
			select g.id, ${from.seasonNo}, s.step, g.training_focus
			from dugout_game g, generate_series(${first}::int, ${last}::int) as s(step)
			where g.id = ${gameId}
			on conflict do nothing`,
	);
}

/** Ledger rows of a season. */
export async function loadTrainingSteps(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<{ step: number; focus: string }[]> {
	const rows = await db.execute<{ step: number; focus: string }>(
		sql`select step, focus from dugout_game_training_step
			where game_id = ${gameId} and season_no = ${seasonNo}
			order by step`,
	);
	return rows.map((r) => ({ step: Number(r.step), focus: r.focus }));
}
