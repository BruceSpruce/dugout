// The world calendar of a career: every league of the world plays its season in WORLD_STEPS
// steps. A league with R <= WORLD_STEPS rounds plays round r in step ceil(r * WORLD_STEPS / R), so
// it pauses in WORLD_STEPS - R steps and plays its last round in the last step, like every other
// league. Pure module: no imports outside src/engine/.

/** Steps of a world season. */
export const WORLD_STEPS = 46;

/** Steps of the promotion playoffs, after the last league step. */
export const PLAYOFF_STEPS = { semi1: 47, semi2: 48, final: 49 } as const;

/** Position of a finished season: nothing is played, the next season waits to be started. */
export const SEASON_END_STEP = 50;

/** Rounds of a play-off competition: two semi-final legs and the final. */
export const PLAYOFF_ROUNDS = 3;

/** Play-off round (1..PLAYOFF_ROUNDS) played in world step `step`; null outside the play-offs. */
export function playoffRoundOf(step: number): number | null {
	const round = step - WORLD_STEPS;
	return Number.isInteger(round) && round >= 1 && round <= PLAYOFF_ROUNDS
		? round
		: null;
}

const checkRounds = (totalRounds: number) => {
	if (
		!Number.isInteger(totalRounds) ||
		totalRounds < 1 ||
		totalRounds > WORLD_STEPS
	) {
		throw new Error(
			`world-calendar: totalRounds ${totalRounds} outside 1..${WORLD_STEPS}`,
		);
	}
};

/** World step of round `round` (1..totalRounds) of a league with `totalRounds` rounds. */
export function stepOfRound(round: number, totalRounds: number): number {
	checkRounds(totalRounds);
	return Math.ceil((round * WORLD_STEPS) / totalRounds);
}

/** Rounds a league with `totalRounds` rounds plays in world step `step` (0 or 1 of them). */
export function roundsAtStep(step: number, totalRounds: number): number[] {
	checkRounds(totalRounds);
	// The smallest round whose step is >= `step`; it plays in `step` or later.
	const r = Math.max(1, Math.ceil(((step - 1) * totalRounds) / WORLD_STEPS));
	const rounds: number[] = [];
	for (
		let x = r;
		x <= totalRounds && stepOfRound(x, totalRounds) <= step;
		x++
	) {
		if (stepOfRound(x, totalRounds) === step) rounds.push(x);
	}
	return rounds;
}

/**
 * The nearest step >= `step` in which a league with `ownTotalRounds` rounds plays; throws for a
 * step outside 1..WORLD_STEPS (the last step always has a match of every league).
 */
export function nextOwnStep(step: number, ownTotalRounds: number): number {
	if (!Number.isInteger(step) || step < 1 || step > WORLD_STEPS) {
		throw new Error(`world-calendar: step ${step} outside 1..${WORLD_STEPS}`);
	}
	for (let s = step; s <= WORLD_STEPS; s++) {
		if (roundsAtStep(s, ownTotalRounds).length > 0) return s;
	}
	throw new Error("world-calendar: no round in the last step");
}

/**
 * The first round of a league that is not played before world step `step`: the league's
 * current round at that step (totalRounds + 1 when the season is over).
 */
export function roundAtStep(step: number, totalRounds: number): number {
	checkRounds(totalRounds);
	let r = 1;
	while (r <= totalRounds && stepOfRound(r, totalRounds) < step) r++;
	return r;
}
