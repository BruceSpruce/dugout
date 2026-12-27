// Training focus of the user's club (S-07, PRD ad 12): game.training_focus is the current choice;
// every written world league position (CALENDAR.leagueStepOf) stamps it into dugout_game_training_step, and the development at
// the end of the season counts the share of steps per focus. Pure helpers plus thin SQL.

import { eq, sql } from "drizzle-orm";

import { CAREER_COUNTRIES, careerLeagueOf } from "~/engine/career-leagues";
import {
	TRAINING_FOCUS_IDS,
	type TrainingFocus,
} from "~/engine/player-development";
import { CALENDAR, WORLD_STEPS } from "~/engine/world-calendar";
import { game } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import type { GamePosition } from "./match-flow";
import { START_COUNTRY } from "./world";

/** Whether `value` is one of TRAINING_FOCUS_IDS. */
export function isTrainingFocus(value: unknown): value is TrainingFocus {
	return (
		typeof value === "string" &&
		(TRAINING_FOCUS_IDS as readonly string[]).includes(value)
	);
}

/**
 * League positions a write covers: the positions [from.round, next.round - 1] at which a league
 * step of `country` is played (CALENDAR.isLeaguePosition; one write can play several league steps,
 * and a step without matches still counts). Empty for its play-off writes.
 */
export function leagueStepsOf(
	from: GamePosition,
	next: GamePosition,
	country: string,
): number[] {
	const first = Math.max(1, from.round);
	const last = next.round - 1;
	const steps: number[] = [];
	for (let p = first; p <= last; p++) {
		if (CALENDAR.isLeaguePosition(p, country)) steps.push(p);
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

/** The country of the human's club, unemployed: of his last club (START_COUNTRY without one). */
export async function loadHumanCountry(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<string> {
	const [row] = await db.execute<{ league_api_id: number }>(
		sql`select cs.league_api_id
			from dugout_game_coach h
			join dugout_game_competition gc on gc.game_id = h.game_id
				and gc.season_no = ${seasonNo} and gc.stage = 'league'
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				and f.home_club_id = coalesce(h.club_id, (
					select s.club_id from dugout_game_coach_spell s
					where s.game_id = h.game_id and s.coach_id = h.id
					order by s.from_season desc, s.from_position desc
					limit 1))
			where h.game_id = ${gameId} and h.is_human
			limit 1`,
	);
	return row ? careerLeagueOf(row.league_api_id).country : START_COUNTRY;
}

/**
 * Stamps the game's current focus on every league step of the human's country in a write
 * (leagueStepsOf), keeping steps already stamped. Run inside the step's transaction, after the
 * position guard.
 */
export async function stampTrainingSteps(
	tx: DbOrTx,
	gameId: number,
	from: GamePosition,
	next: GamePosition,
): Promise<void> {
	const stepsOf = (country: string) => leagueStepsOf(from, next, country);
	// The countries differ only at the end of their leagues.
	const same = CAREER_COUNTRIES.every(
		(c) => stepsOf(c).join() === stepsOf(START_COUNTRY).join(),
	);
	const steps = stepsOf(
		same ? START_COUNTRY : await loadHumanCountry(tx, gameId, from.seasonNo),
	);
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
