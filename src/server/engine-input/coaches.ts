// AI tactics: the favourite formation of each club's coach (global per season, or the game's seat), balanced style.

import { sql } from "drizzle-orm";

import {
	DEFAULT_TACTIC,
	FORMATIONS,
	type FormationId,
	type Tactic,
} from "~/engine/tactics";
import type { Db } from "~/import/api-football/load";
import type { DbOrTx } from "~/server/db/types";

/** Whether a stored formation id is one of FORMATIONS. */
export const isFormation = (x: string): x is FormationId =>
	Object.hasOwn(FORMATIONS, x);

/** Coach's tactic: his formation in balanced style; an unknown formation id = DEFAULT_TACTIC. */
export function coachTactic(formation: string): Tactic {
	return isFormation(formation)
		? { formation, style: "balanced" }
		: DEFAULT_TACTIC;
}

/** Tactic per club id for the coaches of the clubs in the season's fixtures (no coach = no entry). */
export async function loadCoachTactics(
	db: Db,
	competitionSeasonId: number,
): Promise<Map<number, Tactic>> {
	const rows = await db.execute<{ club_id: number; formation: string }>(
		sql`select c.club_id, c.formation from dugout_coach c
			where c.club_id in (
				select home_club_id from dugout_fixture where competition_season_id = ${competitionSeasonId}
				union
				select away_club_id from dugout_fixture where competition_season_id = ${competitionSeasonId}
			)`,
	);
	return new Map(rows.map((r) => [r.club_id, coachTactic(r.formation)]));
}

/**
 * Tactic per club id from the current coaches of a game (dugout_game_coach), the human included;
 * an unemployed coach has no club and no tactic (the formation follows the coach to a new club).
 */
export async function loadGameCoachTactics(
	db: DbOrTx,
	gameId: number,
): Promise<Map<number, Tactic>> {
	const rows = await db.execute<{ club_id: number; formation: string }>(
		sql`select club_id, formation from dugout_game_coach
			where game_id = ${gameId} and club_id is not null`,
	);
	return new Map(rows.map((r) => [r.club_id, coachTactic(r.formation)]));
}
