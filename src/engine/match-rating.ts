// Rating of a player in one match from his statistics: starts at 6.0, every action adds or takes.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { Position } from "./attributes";
import type { PlayerMatchStats } from "./match-events";

type PositionWeights = Record<Position, number>;

const byPosition = (
	Goalkeeper: number,
	Defender: number,
	Midfielder: number,
	Attacker: number,
): PositionWeights => ({ Goalkeeper, Defender, Midfielder, Attacker });

const same = (w: number): PositionWeights => byPosition(w, w, w, w);

export type RatingModel = {
	base: number;
	min: number;
	max: number;
	/** Minutes of the 90 needed for a rating (extra time does not count). */
	minMinutes: number;
	/** Points per action, by the player's own position (not the role of his slot). */
	weights: {
		goal: PositionWeights;
		assist: PositionWeights;
		keyPass: PositionWeights;
		passOk: PositionWeights;
		passLost: PositionWeights;
		tackle: PositionWeights;
		interception: PositionWeights;
		block: PositionWeights;
		duelWon: PositionWeights;
		duelLost: PositionWeights;
		dribbleOk: PositionWeights;
		save: PositionWeights;
		/** Goal let in as the goalkeeper on the pitch. */
		conceded: PositionWeights;
		/** Mistake that led to a goal. */
		error: PositionWeights;
		foul: PositionWeights;
		yellow: PositionWeights;
		red: PositionWeights;
		penaltyMissed: PositionWeights;
		/** Only once the match is over. */
		win: PositionWeights;
		/** Only once the match is over, in proportion to the minutes of the 90 played. */
		cleanSheet: PositionWeights;
	};
};

/**
 * Tuned 2026-12-02 on PL 2024 (`npm run live:calibration -- --league 39 --season 2024`, 3800 matches,
 * seed 1; 10+ minutes): mean 6.78, sd 0.55, 1.8% below 6.0, position means 6.74-6.81, sd of the season
 * means 0.29, best of a match 8.05 on average (10 in 0.4% of matches). Real ratings: mean 6.89, sd
 * 0.50, 1.1% below 6.0.
 */
export const RATING_MODEL: RatingModel = {
	base: 6,
	min: 3,
	max: 10,
	minMinutes: 10,
	weights: {
		goal: same(0.7),
		assist: same(0.4),
		keyPass: same(0.07),
		passOk: byPosition(0.01, 0.008, 0.007, 0.011),
		passLost: same(-0.012),
		tackle: same(0.09),
		interception: same(0.11),
		block: same(0.1),
		duelWon: same(0.03),
		duelLost: byPosition(-0.01, -0.01, -0.01, -0.004),
		dribbleOk: byPosition(0.05, 0.05, 0.04, 0.06),
		save: same(0.18),
		conceded: same(-0.12),
		error: same(-0.6),
		foul: same(-0.03),
		yellow: same(-0.2),
		red: same(-1),
		penaltyMissed: same(-0.6),
		win: same(0.3),
		cleanSheet: byPosition(0.3, 0.15, 0.08, 0),
	},
};

const REGULAR_MINUTES = 90;

/**
 * Rating with one decimal, null below 10 minutes of the 90. `result` is null until the match is
 * over: no part of the result in it yet. `conceded` = goals of the other side while he was on the
 * pitch.
 */
export function matchRating(
	input: {
		stats: PlayerMatchStats;
		position: Position;
		regularMinutes: number;
		result: "win" | "draw" | "loss" | null;
		conceded: number;
	},
	model: RatingModel = RATING_MODEL,
): number | null {
	const { stats: s, position: p, regularMinutes, result } = input;
	if (regularMinutes < model.minMinutes) return null;
	const w = model.weights;
	let x =
		model.base +
		s.goals * w.goal[p] +
		s.assists * w.assist[p] +
		s.keyPasses * w.keyPass[p] +
		s.passesOk * w.passOk[p] +
		(s.passes - s.passesOk) * w.passLost[p] +
		s.tackles * w.tackle[p] +
		s.interceptions * w.interception[p] +
		s.blocks * w.block[p] +
		s.duelsWon * w.duelWon[p] +
		(s.duels - s.duelsWon) * w.duelLost[p] +
		s.dribblesOk * w.dribbleOk[p] +
		s.saves * w.save[p] +
		s.conceded * w.conceded[p] +
		s.errors * w.error[p] +
		s.fouls * w.foul[p] +
		s.yellow * w.yellow[p] +
		s.red * w.red[p] +
		s.penaltiesMissed * w.penaltyMissed[p];
	if (result === "win") x += w.win[p];
	if (result !== null && input.conceded === 0) {
		x += (w.cleanSheet[p] * regularMinutes) / REGULAR_MINUTES;
	}
	return Math.round(Math.min(model.max, Math.max(model.min, x)) * 10) / 10;
}
