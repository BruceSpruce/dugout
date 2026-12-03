import { describe, expect, it } from "vitest";
import type { Counters, PlayerInput, Position } from "./attributes";
import {
	BETA_RANGE,
	FIT_GOALS_TOLERANCE,
	FIT_POINTS_STD_TOLERANCE,
	fitMatchModel,
} from "./calibration-fit";
import { calibrationFitInput } from "./calibration-report";
import { MATCH_MODEL, type MatchModel } from "./match";
import { simulateSeasons } from "./season";

const counters = (goals: number): Counters => ({
	goals,
	penaltyScored: 0,
	shotsTotal: goals * 4,
	shotsOn: goals * 2,
	assists: goals,
	passesKey: 5 + goals,
	passesTotal: 500,
	dribblesSuccess: 5,
	tackles: 20,
	interceptions: 10,
	blocks: 5,
	duels: 100,
	duelsWon: 50,
	dribblesPast: 5,
	saves: 20,
	goalsConceded: 20,
	penaltySaved: 0,
	foulsCommitted: 10,
	yellowCards: 2,
	yellowRedCards: 0,
	redCards: 0,
});

const POSITIONS: Position[] = [
	"Goalkeeper",
	"Goalkeeper",
	...Array<Position>(5).fill("Defender"),
	...Array<Position>(5).fill("Midfielder"),
	...Array<Position>(4).fill("Attacker"),
];

const N_CLUBS = 10;

/** Small double round-robin league, quality falling with club number. */
function league() {
	const clubs = Array.from({ length: N_CLUBS }, (_, i) => ({
		clubId: i + 1,
		name: `Club ${i + 1}`,
		apiId: null,
	}));
	const players: PlayerInput[] = [];
	let id = 1;
	for (const c of clubs) {
		POSITIONS.forEach((position, k) => {
			players.push({
				playerId: id,
				name: `Player ${id}`,
				clubId: c.clubId,
				position,
				minutes: k % 2 === 0 ? 2800 - k * 20 : 600 + k * 30,
				ratingMinutes: 7.8 - c.clubId * 0.02 - (k % 3) * 0.1,
				clubPlayedMinutes: 18 * 90,
				heightCm: null,
				counters: counters(Math.max(0, Math.round(20 - c.clubId) - (k % 4))),
			});
			id++;
		});
	}
	const fixtures = [];
	const ids = clubs.map((c) => c.clubId);
	for (let leg = 0; leg < 2; leg++) {
		for (let r = 0; r < N_CLUBS - 1; r++) {
			for (let i = 0; i < N_CLUBS / 2; i++) {
				const x = ids[i] ?? 0;
				const y = ids[N_CLUBS - 1 - i] ?? 0;
				const flip = ((i + r) % 2 === 0) !== (leg === 0);
				fixtures.push({
					round: leg * (N_CLUBS - 1) + r + 1,
					homeClubId: flip ? y : x,
					awayClubId: flip ? x : y,
				});
			}
			ids.splice(1, 0, ids.pop() ?? 0);
		}
	}
	return calibrationFitInput({
		season: "test",
		players,
		clubs,
		results: [],
		fixtures,
	}).season;
}

const SEASONS = 5;
// Fit logic on the fast analytic match; the event engine is the default.
const opts = { seasons: SEASONS, seed: 2, engine: "analytic" as const };
const input = league();

/** A reachable target: what a known model produces with the fit's own seasons and seed. */
function targetOf(model: MatchModel) {
	const { stats } = simulateSeasons(input, SEASONS, 2, {
		model,
		engine: "analytic",
	});
	return { goalsPerMatch: stats.goalsPerMatch, pointsStd: stats.pointsStd };
}

describe("fitMatchModel", () => {
	it("hits a reachable target within 12 iterations", () => {
		const target = targetOf({
			...MATCH_MODEL,
			strengthBeta: 0.04,
			logBaseGoals: MATCH_MODEL.logBaseGoals + 0.12,
		});
		const fit = fitMatchModel(input, target, opts);
		expect(fit.converged).toBe(true);
		expect(fit.iterations).toBeLessThanOrEqual(12);
		expect(
			Math.abs(fit.sim.goalsPerMatch - target.goalsPerMatch),
		).toBeLessThanOrEqual(FIT_GOALS_TOLERANCE);
		expect(Math.abs(fit.sim.pointsStd - target.pointsStd)).toBeLessThanOrEqual(
			FIT_POINTS_STD_TOLERANCE,
		);
		expect(fit.model.strengthBeta).toBeGreaterThanOrEqual(BETA_RANGE[0]);
		expect(fit.model.strengthBeta).toBeLessThanOrEqual(BETA_RANGE[1]);
		// Untouched parameters come from the base model.
		expect(fit.model.homeAdvantage).toBe(MATCH_MODEL.homeAdvantage);
		expect(fit.model.drawRho).toBe(MATCH_MODEL.drawRho);
	}, 30_000);

	it("is deterministic for the same seed", () => {
		const target = { goalsPerMatch: 2.6, pointsStd: 9 };
		const a = fitMatchModel(input, target, { ...opts, maxIterations: 4 });
		const b = fitMatchModel(input, target, { ...opts, maxIterations: 4 });
		expect(b).toEqual(a);
	}, 30_000);

	it("returns the best model with converged false when the spread is out of the beta range", () => {
		const fit = fitMatchModel(
			input,
			{ goalsPerMatch: 2.7, pointsStd: 200 },
			{ ...opts, maxIterations: 5 },
		);
		expect(fit.converged).toBe(false);
		expect(fit.iterations).toBe(5);
		expect(fit.model.strengthBeta).toBe(BETA_RANGE[1]);
	}, 30_000);

	it("stops without a step when the simulation scores no goals", () => {
		const fit = fitMatchModel(
			input,
			{ goalsPerMatch: 2.7, pointsStd: 9 },
			{ ...opts, base: { ...MATCH_MODEL, logBaseGoals: -50 } },
		);
		expect(fit.sim.goalsPerMatch).toBe(0);
		expect(fit.converged).toBe(false);
		expect(fit.iterations).toBe(1);
		expect(fit.model.logBaseGoals).toBe(-50);
	}, 30_000);
});
