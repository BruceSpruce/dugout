// Player state between matches: cards and suspensions (Premier League rules), injuries, fitness and form.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { PlayerAttributes } from "./attributes";
import type { Rng } from "./rng";

export type PlayerState = {
	/** 0-100, 100 = fully fresh. */
	fitness: number;
	/** -1..1, exponential moving average of recent results. */
	form: number;
	/** Yellow cards counted toward yellow-card bans (a second-yellow dismissal does not count). */
	yellowCount: number;
	/** Club matches still to miss because of a ban. */
	suspendedFor: number;
	/** Club matches still to miss because of an injury. */
	injuredFor: number;
};

export const freshState = (): PlayerState => ({
	fitness: 100,
	form: 0,
	yellowCount: 0,
	suspendedFor: 0,
	injuredFor: 0,
});

export type StateModel = {
	/** Yellow cards per player per match at discipline 50. */
	yellowBase: number;
	/** Straight red cards per player per match at discipline 50. */
	redBase: number;
	/** Chance that a yellow in a match is a second yellow (dismissal). */
	secondYellowShare: number;
	/** Card probability scales by exp(slope * (50 - discipline) / 50). */
	disciplineSlope: number;
	/**
	 * Injury chance per player per 90 minutes at the reference state (relative hazard 1: in-match
	 * fatigue `injuryReferenceFatigue`, proneness 50); `injuryHazard` scales it.
	 */
	injuryRate: number;
	/** Hazard growth with fatigue: x (1 + this x (1 - fitness / 100)); 2 = twice the fresh hazard at 50%. */
	injuryFatigueWeight: number;
	/** Mean fatigue (1 - fitness / 100) on the pitch the hazard is normalised to (empirical, see STATE_MODEL). */
	injuryReferenceFatigue: number;
	/** Hazard change at proneness 100 / 0: x (1 + this x (proneness - 50) / 50). */
	injuryPronenessWeight: number;
	/** Injury length buckets (inclusive match ranges, drawn uniformly within the bucket). */
	injuryDurations: { matches: [number, number]; weight: number }[];
	/**
	 * Fitness points lost per 90 minutes on the pitch: the in-match drop (live fitness) and the cost
	 * of the match are the same number, so fitness after the match = live fitness at its end.
	 */
	fitnessCost: number;
	/** Fitness regained before each round. */
	fitnessRecovery: number;
	/** Weight of the old form in the moving average. */
	formMemory: number;
	/** Strength change at form = +1 / -1. */
	formWeight: number;
};

/**
 * Calibrated 2026-11-13 on PL 2024 (100 seasons, seed 1): yellows 4.24/match (real 4.21), reds 0.140 (real 0.139),
 * injured per club 2.50, bans per club 7.0; match gates unchanged (goals 2.73, home 44.2%, draws 23.8%, std 17.6).
 * secondYellowShare is per yellow card (real: 0.037 second-yellow reds per match / 4.2 yellows).
 *
 * Linear fitness (lineup-subs-hints, 2026-12-06): fitness 77 = 77% of the player's ability before
 * and during the match. fitnessCost 12 / fitnessRecovery 10.5 put the eleven's mean pre-match
 * fitness at 90-92 in leagues 39-42 and the pool (api and generated; was 74-79 at 12 / 9 with a
 * weak fitness weight). Injury hazard: x2 at 50% fitness against a fresh player
 * (injuryFatigueWeight 2), x0.5..1.5 by proneness; injuryReferenceFatigue 0.14 keeps injuries per
 * match at the measured pre-change level (1.47, all leagues within 1%).
 */
export const STATE_MODEL: StateModel = {
	yellowBase: 0.1671,
	redBase: 0.00416,
	secondYellowShare: 0.0088,
	disciplineSlope: 1,
	injuryRate: 0.065,
	injuryFatigueWeight: 2,
	injuryReferenceFatigue: 0.14,
	injuryPronenessWeight: 0.5,
	injuryDurations: [
		{ matches: [1, 1], weight: 0.45 },
		{ matches: [2, 4], weight: 0.3 },
		{ matches: [5, 10], weight: 0.17 },
		{ matches: [11, 25], weight: 0.08 },
	],
	fitnessCost: 12,
	fitnessRecovery: 10.5,
	formMemory: 0.7,
	formWeight: 0.03,
};

export type RedCard = "none" | "straight" | "second-yellow";

export type MatchEvents = {
	state: PlayerState;
	yellow: boolean;
	red: RedCard;
	/** Injury length in matches, 0 = no injury. */
	injured: number;
	/** Matches of ban added by this match. */
	banned: number;
};

const MAX_CARD_PROBABILITY = 0.95;

export const isAvailable = (s: PlayerState): boolean =>
	s.suspendedFor === 0 && s.injuredFor === 0;

function cardProbability(
	base: number,
	discipline: number,
	model: StateModel,
): number {
	const p = base * Math.exp((model.disciplineSlope * (50 - discipline)) / 50);
	return Math.min(MAX_CARD_PROBABILITY, Math.max(0, p));
}

/** Injury length in matches from the model buckets; always consumes exactly 2 rng() calls. */
export function drawInjuryDuration(
	rng: Rng,
	model: StateModel = STATE_MODEL,
): number {
	const total = model.injuryDurations.reduce((s, d) => s + d.weight, 0);
	const pick = rng() * total;
	const u = rng();
	let acc = 0;
	let chosen = model.injuryDurations[model.injuryDurations.length - 1];
	for (const bucket of model.injuryDurations) {
		acc += bucket.weight;
		if (pick < acc) {
			chosen = bucket;
			break;
		}
	}
	if (!chosen) return 0;
	const [min, max] = chosen.matches;
	return min + Math.floor(u * (max - min + 1));
}

/**
 * Bans from reaching a yellow-card threshold. PL rules for 38 rounds (5 by round 19, 10 by round
 * 32, 15 any time); the round cutoffs scale with the season length (34 -> 17/29, 46 -> 23/39).
 */
export function yellowBan(
	count: number,
	round: number,
	totalRounds = 38,
): number {
	if (count === 5 && round <= Math.round((19 * totalRounds) / 38)) return 1;
	if (count === 10 && round <= Math.round((32 * totalRounds) / 38)) return 2;
	if (count === 15) return 3;
	return 0;
}

/**
 * Events of one match for a player of the starting eleven. Always consumes exactly 6 rng()
 * calls (yellow, second yellow, straight red, injury, 2 for the injury duration) whatever the
 * outcome, so rng streams stay aligned between variants of the same season.
 */
export function matchEvents(
	player: PlayerAttributes,
	state: PlayerState,
	round: number,
	rng: Rng,
	model: StateModel = STATE_MODEL,
	totalRounds = 38,
): MatchEvents {
	const p = eventProbabilities(player, model, state);
	const uYellow = rng();
	const uSecond = rng();
	const uRed = rng();
	const uInjury = rng();
	const duration = drawInjuryDuration(rng, model);

	const yellow = uYellow < p.yellow;
	let red: RedCard = "none";
	if (yellow && uSecond < p.secondYellowShare) red = "second-yellow";
	else if (uRed < p.red) red = "straight";

	const injured = uInjury < p.injury ? duration : 0;
	const after = applyCards(state, yellow, red, round, totalRounds);

	return {
		state: {
			...after.state,
			fitness: Math.max(0, state.fitness - model.fitnessCost),
			injuredFor: Math.max(state.injuredFor, injured),
		},
		yellow,
		red,
		injured,
		banned: after.banned,
	};
}

/**
 * Per-match (90 minutes) event probabilities of one player; the same rules drive batch and live
 * matches. `injury` is the chance over 90 minutes from kickoff at the state's fitness (missing =
 * fresh), see injuryChance.
 */
export function eventProbabilities(
	player: PlayerAttributes,
	model: StateModel = STATE_MODEL,
	state?: PlayerState,
): { yellow: number; red: number; secondYellowShare: number; injury: number } {
	return {
		yellow: cardProbability(model.yellowBase, player.discipline, model),
		red: cardProbability(model.redBase, player.discipline, model),
		secondYellowShare: model.secondYellowShare,
		injury: injuryChance(player, state?.fitness ?? 100, 0, 90, model),
	};
}

/** Share of a player's ability at `fitness` (0-100), linear: 77 -> 0.77; clamped to 0..1. */
export function fitnessShare(fitness: number): number {
	return Math.min(100, Math.max(0, fitness)) / 100;
}

/** Fitness after `minutes` on the pitch from `kickoff`: fitnessCost per 90 minutes, never below 0. */
export function liveFitness(
	kickoff: number,
	minutes: number,
	model: StateModel = STATE_MODEL,
): number {
	return Math.max(0, kickoff - (model.fitnessCost * Math.max(0, minutes)) / 90);
}

/** Proneness part of the injury hazard: 1 at proneness 50, never below 0. */
function pronenessFactor(proneness: number, model: StateModel): number {
	return Math.max(0, 1 + (model.injuryPronenessWeight * (proneness - 50)) / 50);
}

/**
 * Relative injury hazard at a fitness and proneness: rises with fatigue (1 - fitness / 100) and
 * with proneness, 1 at the reference fatigue and proneness 50.
 */
export function injuryHazard(
	fitness: number,
	proneness: number,
	model: StateModel = STATE_MODEL,
): number {
	const fatigue = 1 - fitnessShare(fitness);
	return (
		((1 + model.injuryFatigueWeight * fatigue) /
			(1 + model.injuryFatigueWeight * model.injuryReferenceFatigue)) *
		pronenessFactor(proneness, model)
	);
}

const MAX_INJURY_PROBABILITY = 1;

/**
 * Chance of an injury between minutes `from` and `to` after a player's entry (minutes he has
 * played), with kickoff fitness `kickoff`: injuryRate x the integral of injuryHazard over the
 * interval / 90, in closed form (live fitness falls linearly to 0, then stays there).
 */
export function injuryChance(
	player: Pick<PlayerAttributes, "values">,
	kickoff: number,
	from: number,
	to: number,
	model: StateModel = STATE_MODEL,
): number {
	const a = Math.max(0, from);
	const b = Math.max(a, to);
	if (b === a || model.injuryRate <= 0) return 0;
	const f0 = Math.min(100, Math.max(0, kickoff));
	const c = model.fitnessCost / 90;
	// Integral of live fitness over [a, b]: linear until it reaches 0 at tz.
	let fitnessArea: number;
	if (c <= 0) fitnessArea = f0 * (b - a);
	else {
		const tz = f0 / c;
		const e = Math.min(b, tz);
		fitnessArea = e > a ? f0 * (e - a) - (c * (e * e - a * a)) / 2 : 0;
	}
	const fatigueArea = b - a - fitnessArea / 100;
	const w = model.injuryFatigueWeight;
	const hazardArea =
		((b - a + w * fatigueArea) / (1 + w * model.injuryReferenceFatigue)) *
		pronenessFactor(player.values.injuryProneness, model);
	return Math.min(
		MAX_INJURY_PROBABILITY,
		Math.max(0, (model.injuryRate * hazardArea) / 90),
	);
}

/**
 * Yellow count and bans from one match's cards (a second-yellow dismissal does not count as a
 * yellow). With `countYellows` false (a cup match) a yellow changes neither the count nor the bans;
 * red cards ban as in any match.
 */
export function applyCards(
	state: PlayerState,
	yellow: boolean,
	red: RedCard,
	round: number,
	totalRounds = 38,
	countYellows = true,
): { state: PlayerState; banned: number } {
	let banned = 0;
	let yellowCount = state.yellowCount;
	if (red === "second-yellow") banned = 1;
	else if (red === "straight") banned = 3;
	if (countYellows && yellow && red !== "second-yellow") {
		yellowCount += 1;
		banned += yellowBan(yellowCount, round, totalRounds);
	}
	return {
		state: { ...state, yellowCount, suspendedFor: state.suspendedFor + banned },
		banned,
	};
}

/**
 * State after a live match for a player who was on the pitch for `minutes` (at most `matchEnd`:
 * 90, or 120 after extra time; missing = 90): fitness drops by fitnessCost x minutes / 90, cards
 * and injury as in `matchEvents` (`countYellows` false: yellows not counted, see applyCards;
 * missing = true). Form is updated separately (updateForm).
 */
export function applyLiveOutcome(
	state: PlayerState,
	outcome: {
		yellow: boolean;
		red: RedCard;
		injured: number;
		minutes: number;
		matchEnd?: 90 | 120;
		countYellows?: boolean;
	},
	round: number,
	model: StateModel = STATE_MODEL,
	totalRounds = 38,
): PlayerState {
	const after = applyCards(
		state,
		outcome.yellow,
		outcome.red,
		round,
		totalRounds,
		outcome.countYellows ?? true,
	);
	const minutes = Math.min(
		outcome.matchEnd ?? 90,
		Math.max(0, outcome.minutes),
	);
	return {
		...after.state,
		fitness: Math.max(0, state.fitness - (model.fitnessCost * minutes) / 90),
		injuredFor: Math.max(state.injuredFor, outcome.injured),
	};
}

export function updateForm(
	state: PlayerState,
	result: "win" | "draw" | "loss",
	model: StateModel = STATE_MODEL,
): PlayerState {
	const target = result === "win" ? 1 : result === "loss" ? -1 : 0;
	return {
		...state,
		form: model.formMemory * state.form + (1 - model.formMemory) * target,
	};
}

/**
 * Start of a round for a player. `available` is judged on the incoming state (a ban of N means
 * the player misses the club's next N matches); counters then drop by 1 when the club plays.
 */
export function beforeRound(
	state: PlayerState,
	played: boolean,
	model: StateModel = STATE_MODEL,
): { state: PlayerState; available: boolean } {
	const available = isAvailable(state);
	return {
		available,
		state: {
			...state,
			fitness: Math.min(100, state.fitness + model.fitnessRecovery),
			suspendedFor: played
				? Math.max(0, state.suspendedFor - 1)
				: state.suspendedFor,
			injuredFor: played ? Math.max(0, state.injuredFor - 1) : state.injuredFor,
		},
	};
}

/** Pre-match ability: overall x fitnessShare (linear: fitness 77 = 77%) x form. */
export function effectiveOverall(
	player: PlayerAttributes,
	state: PlayerState,
	model: StateModel = STATE_MODEL,
): number {
	return (
		player.overall *
		fitnessShare(state.fitness) *
		(1 + model.formWeight * state.form)
	);
}
