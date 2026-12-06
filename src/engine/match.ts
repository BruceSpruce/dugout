// Single-match model: expected goals from the strength gap and home advantage (the intensity of the
// event engine) and a joint score distribution (Poisson goals with a Dixon-Coles low-score
// correction), its analytic approximation for the coach points and the analytic season path.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { Rng } from "./rng";

export type MatchModel = {
	logBaseGoals: number;
	homeAdvantage: number;
	strengthBeta: number;
	/** Dixon-Coles rho for low scores; 0 means independent Poisson goals. */
	drawRho: number;
};

/** Scores 0..MAX_GOALS are modelled per side; the probability mass beyond is negligible. */
export const MAX_GOALS = 10;

/**
 * Calibrated 2026-11-13 on PL 2024 (100 seasons, seed 1) after the attack/defense ratings (S-06): goals 2.68,
 * home wins 43.2%, draws 24.7%, points std 18.3. logBaseGoals 0.07 -> -0.08: role-weighted attack exceeds
 * defense by ~2.8 points on average, which alone lifted goals to 3.11.
 * Matches are played by the event engine (live-match.ts); the score grid below is only its analytic
 * approximation for the expected result of the coach points (outcomeProbabilities). drawRho -0.1 ->
 * -0.075 fitted 2026-12-03 to the event engine: W/D/L of the grid vs 20000 matches per pair of
 * strength differences -20..+20 differ by at most 0.5 pp (0.9 pp at -0.1).
 */
export const MATCH_MODEL: MatchModel = {
	logBaseGoals: -0.08,
	homeAdvantage: 0.25,
	strengthBeta: 0.055,
	drawRho: -0.075,
};

export type Ratings = { attack: number; defense: number };

/**
 * Share of the kickoff ratings the event engine plays at over a match on average: linear in-match
 * fatigue (fitnessCost per 90 minutes, live / kickoff fitness) and the AI's fatigue substitutions
 * shrink both sides, so the gap of a match is about 95% of the kickoff gap. outcomeProbabilities
 * applies it. Fitted 2026-12-06 (lineup-subs-hints) to the event engine: W/D/L of the grid vs
 * 20000 matches per strength difference -20..+20 within 0.5 pp (2.4 pp without it).
 */
export const IN_MATCH_RATING_SHARE = 0.95;

/** Length of extra time (30 minutes) as a share of the 90-minute match. */
export const EXTRA_TIME_SHARE = 1 / 3;

/** The model of extra time: expected goals of the match x EXTRA_TIME_SHARE. */
export function extraTimeModel(model: MatchModel): MatchModel {
	return {
		...model,
		logBaseGoals: model.logBaseGoals + Math.log(EXTRA_TIME_SHARE),
	};
}

/** The model on a neutral pitch: no home advantage. */
export function neutralModel(model: MatchModel): MatchModel {
	return { ...model, homeAdvantage: 0 };
}

/** Goals from one side's attack against the other's defense; attack = defense = strength is the strength-gap model. */
export function expectedGoalsRatings(
	home: Ratings,
	away: Ratings,
	model: MatchModel = MATCH_MODEL,
): { home: number; away: number } {
	return {
		home: Math.exp(
			model.logBaseGoals +
				model.homeAdvantage +
				model.strengthBeta * (home.attack - away.defense),
		),
		away: Math.exp(
			model.logBaseGoals + model.strengthBeta * (away.attack - home.defense),
		),
	};
}

export function expectedGoals(
	homeStrength: number,
	awayStrength: number,
	model: MatchModel = MATCH_MODEL,
): { home: number; away: number } {
	return expectedGoalsRatings(
		{ attack: homeStrength, defense: homeStrength },
		{ attack: awayStrength, defense: awayStrength },
		model,
	);
}

function poissonPmf(lambda: number): number[] {
	const pmf: number[] = [];
	let p = Math.exp(-lambda);
	for (let k = 0; k <= MAX_GOALS; k++) {
		pmf.push(p);
		p = (p * lambda) / (k + 1);
	}
	return pmf;
}

/** Dixon-Coles correction factor for low scores; 1 elsewhere. */
function tau(
	x: number,
	y: number,
	lambdaHome: number,
	lambdaAway: number,
	rho: number,
): number {
	if (x === 0 && y === 0) return 1 - lambdaHome * lambdaAway * rho;
	if (x === 0 && y === 1) return 1 + lambdaHome * rho;
	if (x === 1 && y === 0) return 1 + lambdaAway * rho;
	if (x === 1 && y === 1) return 1 - rho;
	return 1;
}

/** Score probabilities [home][away] for 0..MAX_GOALS; non-negative, sums to 1. */
export function scoreProbabilities(
	lambdaHome: number,
	lambdaAway: number,
	rho: number,
): number[][] {
	const homePmf = poissonPmf(lambdaHome);
	const awayPmf = poissonPmf(lambdaAway);
	let total = 0;
	const grid = homePmf.map((ph, x) =>
		awayPmf.map((pa, y) => {
			const cell =
				Math.max(0, tau(x, y, lambdaHome, lambdaAway, rho)) * ph * pa;
			total += cell;
			return cell;
		}),
	);
	return grid.map((row) => row.map((cell) => cell / total));
}

/**
 * P(home win / draw / away win) from the score grid at the kickoff ratings x IN_MATCH_RATING_SHARE
 * (the ratings the event engine plays at on average), so the expected result of the coach points
 * agrees with the simulation. Sums to 1.
 */
export function outcomeProbabilities(
	home: Ratings,
	away: Ratings,
	model: MatchModel = MATCH_MODEL,
): { home: number; draw: number; away: number } {
	const s = IN_MATCH_RATING_SHARE;
	const lambda = expectedGoalsRatings(
		{ attack: home.attack * s, defense: home.defense * s },
		{ attack: away.attack * s, defense: away.defense * s },
		model,
	);
	const grid = scoreProbabilities(lambda.home, lambda.away, model.drawRho);
	let homeWin = 0;
	let draw = 0;
	let awayWin = 0;
	grid.forEach((row, x) => {
		row.forEach((p, y) => {
			if (x > y) homeWin += p;
			else if (x === y) draw += p;
			else awayWin += p;
		});
	});
	return { home: homeWin, draw, away: awayWin };
}

/** One rng() call: inverse-CDF draw over the score grid, row by row (home, then away). */
export function simulateMatchRatings(
	home: Ratings,
	away: Ratings,
	rng: Rng,
	model: MatchModel = MATCH_MODEL,
): { homeGoals: number; awayGoals: number } {
	const lambda = expectedGoalsRatings(home, away, model);
	const grid = scoreProbabilities(lambda.home, lambda.away, model.drawRho);
	let u = rng();
	let last = { homeGoals: 0, awayGoals: 0 };
	for (let x = 0; x < grid.length; x++) {
		const row = grid[x] ?? [];
		for (let y = 0; y < row.length; y++) {
			const p = row[y] ?? 0;
			if (p <= 0) continue;
			if (u < p) return { homeGoals: x, awayGoals: y };
			u -= p;
			last = { homeGoals: x, awayGoals: y };
		}
	}
	return last;
}

export function simulateMatch(
	homeStrength: number,
	awayStrength: number,
	rng: Rng,
	model: MatchModel = MATCH_MODEL,
): { homeGoals: number; awayGoals: number } {
	return simulateMatchRatings(
		{ attack: homeStrength, defense: homeStrength },
		{ attack: awayStrength, defense: awayStrength },
		rng,
		model,
	);
}
