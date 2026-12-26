// Engine input for the calibration report: everything `loadAttributesInput` returns plus the
// full season schedule (round, home, away), the coaches' tactics and the version's match model.

import { sql } from "drizzle-orm";

import type { CalibrationReportInput } from "~/engine/calibration-report";
import type { MatchModel } from "~/engine/match";
import type { Tier } from "~/engine/tier-strength";
import type { Db } from "~/import/api-football/load";
import { loadAttributesInput } from "./attributes-input";
import { loadCoachTactics } from "./coaches";
import { loadSeasonMatchModel } from "./competition-season";

export type CalibrationInput = Omit<CalibrationReportInput, "season"> & {
	model: MatchModel;
	tier?: Tier;
};

/** Null when there is no competition_season row with this id. */
export async function loadSeasonInput(
	db: Db,
	id: number,
): Promise<CalibrationInput | null> {
	const base = await loadAttributesInput(db, id);
	if (!base) return null;
	const rows = await db.execute<{
		round: number;
		home_club_id: number;
		away_club_id: number;
	}>(
		sql`select round, home_club_id, away_club_id from dugout_fixture
			where competition_season_id = ${id}
			order by round, kickoff_at, id`,
	);
	return {
		...base,
		fixtures: rows.map((r) => ({
			round: Number(r.round),
			homeClubId: r.home_club_id,
			awayClubId: r.away_club_id,
		})),
		tactics: await loadCoachTactics(db, id),
		model: await loadSeasonMatchModel(db, id),
	};
}
