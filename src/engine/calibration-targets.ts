// Calibration targets of leagues without results: means of the real season per tier, used instead of
// the PRD ranges and as the target of the fit. A league with results is compared with them, never
// with these numbers.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import { findCareerLeague } from "./career-leagues";
import type { Tier } from "./tier-strength";

export type CalibrationTarget = {
	goalsPerMatch: number;
	homeWinPct: number;
	drawPct: number;
	/** Target of the fit and an informational row of the report, not a gate. */
	pointsStd: number;
};

/** Spanish tiers 3 (Primera Federación) and 4 (Segunda Federación), real 2024/25 means of the tier. */
const SPANISH_TARGETS: Partial<Record<Tier, CalibrationTarget>> = {
	3: { goalsPerMatch: 2.42, homeWinPct: 43, drawPct: 32, pointsStd: 7.9 },
	4: { goalsPerMatch: 2.32, homeWinPct: 43, drawPct: 27, pointsStd: 12.9 },
};

/** Undefined for a league without a fixed target (results or the PRD ranges apply). */
export function calibrationTargetOf(
	leagueApiId: number,
): CalibrationTarget | undefined {
	const league = findCareerLeague(leagueApiId);
	return league?.country === "Spain" ? SPANISH_TARGETS[league.tier] : undefined;
}
