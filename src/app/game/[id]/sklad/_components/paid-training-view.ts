// Derived facts of the paid training panel. Plain module (no "use client"), so the server page and
// the client panel may both import it; the chances and gains come from PAID_TRAINING.

import { PAID_TRAINING, type TrainingChoice } from "~/engine/paid-training";
import type { TrainingArea } from "~/engine/player-development";
import { CALENDAR } from "~/engine/world-calendar";
import type { TrainingView } from "~/server/game/paid-training";

export type TrainingKind = TrainingChoice["kind"];

/** Format options of a price or a balance: up to three decimals (the pool price is 0.025). */
export const pointsFormat = {
	minimumFractionDigits: 0,
	maximumFractionDigits: 3,
} as const;

/**
 * A balance at the shown precision, rounded down: a balance shown as the price is really enough
 * for it (floating noise tolerated).
 */
export const shownBalance = (points: number): number =>
	Math.floor(points * 1000 + 1e-6) / 1000;

/** Chance of improving and gain in attribute points per trained player of a kind. */
export function kindFacts(kind: TrainingKind): {
	chance: number;
	gain: number;
} {
	return kind === "team"
		? { chance: PAID_TRAINING.teamChance, gain: PAID_TRAINING.teamGain }
		: {
				chance: PAID_TRAINING.individualChance,
				gain: PAID_TRAINING.individualGain,
			};
}

/** Players the area can train now, in the order of the squad. */
export function playersOfArea(
	view: Pick<TrainingView, "players" | "areas">,
	area: TrainingArea,
): TrainingView["players"] {
	const ids = new Set(view.areas[area]);
	return view.players.filter((p) => ids.has(p.playerId));
}

/** The chosen player if the area can still train him, else null (the selection resets). */
export function validPlayer(
	view: Pick<TrainingView, "players" | "areas">,
	area: TrainingArea,
	playerId: number | null,
): number | null {
	return playerId !== null && view.areas[area].includes(playerId)
		? playerId
		: null;
}

/**
 * Whether the shown session belongs to the league step the game is at (bought in this round);
 * otherwise it is the previous one.
 */
export function isCurrentSession(
	view: Pick<TrainingView, "seasonNo" | "round" | "session">,
): boolean {
	return (
		view.session !== null &&
		view.session.seasonNo === view.seasonNo &&
		view.session.leagueStep === CALENDAR.upcomingLeagueStep(view.round)
	);
}
