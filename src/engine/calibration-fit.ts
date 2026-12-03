// Match-model fit: finds strengthBeta and logBaseGoals at which simulated seasons hit the real
// season's goals per match and points spread.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import { MATCH_MODEL, type MatchModel } from "./match";
import { type SeasonEngine, type SeasonInput, simulateSeasons } from "./season";
import type { Tactic } from "./tactics";

/** Search interval of strengthBeta (inclusive). */
export const BETA_RANGE: readonly [number, number] = [0.02, 0.09];
/** Convergence: |goals - target| and |points std - target|. */
export const FIT_GOALS_TOLERANCE = 0.03;
export const FIT_POINTS_STD_TOLERANCE = 0.4;
/** Goals error below which the points spread is trusted for the beta step. */
const FIT_GOALS_SETTLED = 0.05;

export type FitTarget = { goalsPerMatch: number; pointsStd: number };

export type FitOptions = {
	seasons?: number;
	seed?: number;
	base?: MatchModel;
	maxIterations?: number;
	/** How matches are played (SeasonOptions.engine); missing = the event engine. */
	engine?: SeasonEngine;
};

export type FitResult = {
	model: MatchModel;
	sim: FitTarget;
	iterations: number;
	converged: boolean;
};

const clamp = (x: number, [lo, hi]: readonly [number, number]) =>
	Math.min(hi, Math.max(lo, x));

/**
 * Alternating search: each iteration simulates the current model, then moves logBaseGoals by
 * ln(target / sim goals) and strengthBeta by one secant step on the points spread, kept inside a
 * bracket within BETA_RANGE (bisection when the secant leaves it). Beta moves only once goals are
 * near the target, and the goals step anticipates the goals change of the beta step. Deterministic:
 * every evaluation uses the same seed. Without convergence returns the best model found (largest
 * error relative to its tolerance).
 */
export function fitMatchModel(
	input: SeasonInput & { tactics?: Map<number, Tactic> },
	target: FitTarget,
	opts: FitOptions = {},
): FitResult {
	const seasons = opts.seasons ?? 30;
	const seed = opts.seed ?? 2;
	const base = opts.base ?? MATCH_MODEL;
	const maxIterations = Math.max(1, opts.maxIterations ?? 12);
	const tactics = input.tactics;

	let lo = BETA_RANGE[0];
	let hi = BETA_RANGE[1];
	let beta = clamp(base.strengthBeta, BETA_RANGE);
	let logBaseGoals = base.logBaseGoals;
	let prev: { beta: number; std: number } | undefined;
	let hPrev: { beta: number; h: number } | undefined;
	let gPrev:
		| { beta: number; logBaseGoals: number; lnGoals: number }
		| undefined;
	let best: (FitResult & { error: number }) | undefined;
	let iterations = 0;

	for (let i = 1; i <= maxIterations; i++) {
		iterations = i;
		const model: MatchModel = { ...base, strengthBeta: beta, logBaseGoals };
		const { stats } = simulateSeasons(input, seasons, seed, {
			model,
			...(tactics ? { tactics } : {}),
			...(opts.engine ? { engine: opts.engine } : {}),
		});
		const sim = {
			goalsPerMatch: stats.goalsPerMatch,
			pointsStd: stats.pointsStd,
		};
		const goalsErr = Math.abs(sim.goalsPerMatch - target.goalsPerMatch);
		const stdErr = Math.abs(sim.pointsStd - target.pointsStd);
		const error = Math.max(
			goalsErr / FIT_GOALS_TOLERANCE,
			stdErr / FIT_POINTS_STD_TOLERANCE,
		);
		if (!best || error < best.error) {
			best = { model, sim, iterations: i, converged: false, error };
		}
		if (error <= 1) {
			return { model, sim, iterations: i, converged: true };
		}

		// Goals scale as exp(logBaseGoals) at a fixed beta: h(beta) = ln(goals) - logBaseGoals.
		const h =
			sim.goalsPerMatch > 0 ? Math.log(sim.goalsPerMatch) - logBaseGoals : 0;
		let next = beta;
		// The spread also grows with goals, so beta moves only once goals are near the target;
		// until then only logBaseGoals steps (bracket and secant would see a biased spread).
		if (goalsErr <= FIT_GOALS_SETTLED) {
			// Points spread grows with beta: narrow the bracket around the target.
			if (sim.pointsStd < target.pointsStd) lo = Math.max(lo, beta);
			else hi = Math.min(hi, beta);
			let guess: number | undefined;
			if (prev && prev.beta !== beta && prev.std !== sim.pointsStd) {
				const slope = (sim.pointsStd - prev.std) / (beta - prev.beta);
				if (slope > 0) {
					guess = beta + (target.pointsStd - sim.pointsStd) / slope;
				}
			} else if (!prev && sim.pointsStd > 0) {
				// First step: spread taken as proportional to beta.
				guess = (beta * target.pointsStd) / sim.pointsStd;
			}
			if (
				guess === undefined ||
				!Number.isFinite(guess) ||
				guess < lo ||
				guess > hi
			) {
				// Secant left the bracket: clamp the first step, bisect afterwards.
				guess =
					!prev && guess !== undefined ? clamp(guess, [lo, hi]) : (lo + hi) / 2;
			}
			prev = { beta, std: sim.pointsStd };
			next = guess;
		}
		// logBaseGoals += ln(target / sim), plus the goals change the beta step brings
		// (slope of h between the last two betas; none before the first beta step).
		const hSlope =
			hPrev && hPrev.beta !== beta ? (h - hPrev.h) / (beta - hPrev.beta) : 0;
		// At an unchanged beta the observed d ln(goals) / d logBaseGoals (>= 1) damps the step,
		// so rng-path jumps in the simulated goals do not make it oscillate.
		const damp =
			gPrev && gPrev.beta === beta && gPrev.logBaseGoals !== logBaseGoals
				? clamp(
						(h + logBaseGoals - gPrev.lnGoals) /
							(logBaseGoals - gPrev.logBaseGoals),
						[1, 4],
					)
				: 1;
		const logBaseBefore = logBaseGoals;
		if (sim.goalsPerMatch > 0 && target.goalsPerMatch > 0) {
			gPrev = { beta, logBaseGoals, lnGoals: h + logBaseGoals };
			logBaseGoals +=
				Math.log(target.goalsPerMatch / sim.goalsPerMatch) / damp -
				hSlope * (next - beta);
		}
		// No step (e.g. zero simulated goals): the next evaluation would repeat this one.
		if (next === beta && logBaseGoals === logBaseBefore) break;
		if (next !== beta) hPrev = { beta, h };
		beta = next;
	}

	if (!best) throw new Error("fitMatchModel: no evaluation");
	return {
		model: best.model,
		sim: best.sim,
		iterations,
		converged: false,
	};
}
