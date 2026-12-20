// Paid training (coach points -> training sessions, issue #62): price, eligibility, the draws of a
// team or individual session, injuries, and the AI coach's decision. Values are on the 0.1 grid:
// gains are integer tenths.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { AttributeId, PlayerAttributes } from "./attributes";
import { COACH_POINTS, matchWeight } from "./coach-points";
import {
	POSITION_AREA,
	TRAINING_GROUPS,
	type TrainingArea,
} from "./player-development";
import {
	drawInjuryDuration,
	freshState,
	injuryHazard,
	type PlayerState,
} from "./player-state";
import type { Rng } from "./rng";

/** Sub-stream key for `deriveSeed(gameId, STREAM_TRAINING, seasonNo, leagueStep, coachId)`. */
export const STREAM_TRAINING = 21;

/**
 * Parameters of a paid session, tuned with `npm run training:report` (10 seasons, 5 runs; rerun it
 * after any change here). maxSessionsPerSeason 15 and teamChance 0.05 are the owner's numbers; the
 * price and the expected gain of a session are three times those of 0.3.0 (46 league steps / 15
 * sessions = 3.07), so a season of training keeps its total weight.
 * Measured 2026-12-20 (generated squads, seeds 1 / 2 / 3, all gates PASS):
 * - AI coaches: 0.93-0.97 sessions per coach and season (gate 2/3-8/3); median coach points of B
 *   after season 10 are 60-84% of A per tier 1-4 (gate >= 50%); points std and immediate
 *   relegations equal A within noise (immediate 34-35% in A, 34-37% in B); mean overall of B at
 *   most +0.53 above A; lowest balance after paying 0.00-0.11 (never below zero).
 * - A club that trains at every step it can afford until the limit (15 sessions a season): after
 *   season 1 best eleven rating + coach offset -0.27 / -0.24 / -0.30 against A (the points it paid
 *   are felt at once), after season 10 +1.79 / +0.94 / +1.33 (mean of tiers 1-4, gate > 0; seed 1
 *   per tier +0.9 / +1.2 / +2.3 / +2.7), squad overall +1.32 / +0.64 / +1.09 (gate <= +5).
 * Both kinds gain the same, at different chances, so the starters' expected gain per session is
 * about equal (11 x 0.05 x 3.6 = 1.98 against 0.6 x 3.6 = 2.16).
 *
 * Meaning of the fields:
 * - maxSessionsPerSeason: sessions a coach may buy in one season, over all his clubs.
 * - priceShare: price of a session as a share of the stakes B x w of a match of the tier.
 * - teamChance / individualChance: chance that a trained player improves.
 * - teamGain / individualGain: gain of one attribute in attribute points.
 * - injuryChance: injury chance per trained player of a team session at hazard 1.
 * - aiReserveStakes: an AI coach keeps this many stakes (B x w) after paying.
 * - aiSessionChance: chance per league step that an AI coach with a surplus trains.
 */
export const PAID_TRAINING = {
	maxSessionsPerSeason: 15,
	priceShare: 0.375,
	teamChance: 0.05,
	individualChance: 0.6,
	teamGain: 3.6,
	individualGain: 3.6,
	injuryChance: 0.01,
	aiReserveStakes: 3,
	aiSessionChance: 0.023,
};

const MAX_TENTHS = 999;

/** The five training areas (`balanced` is not an area). */
export const TRAINING_AREAS = Object.keys(TRAINING_GROUPS) as TrainingArea[];

export type TrainingChoice =
	| { kind: "team"; area: TrainingArea }
	| { kind: "individual"; area: TrainingArea; playerId: number };

/** What a session needs of a player. */
export type TrainingPlayer = Pick<
	PlayerAttributes,
	"playerId" | "position" | "values" | "overall"
>;

/** Player states by player id; a missing entry is a fresh player. */
export type TrainingStates = Map<number, PlayerState>;

export type TrainingGain = {
	playerId: number;
	attribute: AttributeId;
	/** Integer tenths of an attribute point, > 0. */
	tenths: number;
};

export type TrainingInjury = { playerId: number; matches: number };

export type TrainingResult = {
	gains: TrainingGain[];
	injuries: TrainingInjury[];
};

/** Price of a session of a coach of the tier, in points. */
export function sessionPrice(tier: number): number {
	return PAID_TRAINING.priceShare * COACH_POINTS.base * matchWeight(tier);
}

/** Whether `points` cover a session of the tier (exactly the price is enough). */
export function canAfford(points: number, tier: number): boolean {
	return points >= sessionPrice(tier);
}

/** Sessions a coach may still buy this season after `used` of them; never below 0. */
export function sessionsLeft(used: number): number {
	return Math.max(0, PAID_TRAINING.maxSessionsPerSeason - used);
}

/**
 * Players a choice trains: not injured (suspended players train). `goalkeeping` trains goalkeepers
 * only, `physical` everyone, the other areas outfield players only. Individual: exactly the chosen
 * player under the same eligibility, else nobody. Squad order is kept.
 */
export function trainees(
	squad: readonly TrainingPlayer[],
	states: TrainingStates,
	choice: TrainingChoice,
): TrainingPlayer[] {
	return squad.filter((p) => {
		if (choice.kind === "individual" && p.playerId !== choice.playerId) {
			return false;
		}
		if ((states.get(p.playerId) ?? freshState()).injuredFor > 0) return false;
		if (choice.area === "physical") return true;
		return choice.area === "goalkeeping"
			? p.position === "Goalkeeper"
			: p.position !== "Goalkeeper";
	});
}

/**
 * One session: per trainee exactly 5 rng draws (improvement roll, attribute, injury roll, the two
 * of drawInjuryDuration), whatever the outcome. Improvement: one attribute of the area, drawn
 * uniformly, gains the kind's gain, clamped to 99.9 (a zero gain is not recorded). Injury (team
 * session only): chance injuryChance x injuryHazard(fitness, proneness), length from
 * drawInjuryDuration.
 */
export function runSession(
	input: {
		choice: TrainingChoice;
		squad: readonly TrainingPlayer[];
		states: TrainingStates;
	},
	rng: Rng,
): TrainingResult {
	const { choice } = input;
	const team = choice.kind === "team";
	const chance = team
		? PAID_TRAINING.teamChance
		: PAID_TRAINING.individualChance;
	const gainTenths = Math.round(
		(team ? PAID_TRAINING.teamGain : PAID_TRAINING.individualGain) * 10,
	);
	const group = TRAINING_GROUPS[choice.area];
	const gains: TrainingGain[] = [];
	const injuries: TrainingInjury[] = [];
	for (const p of trainees(input.squad, input.states, choice)) {
		const improve = rng();
		const pick = rng();
		const hurt = rng();
		const length = drawInjuryDuration(rng);
		if (improve < chance) {
			const attribute =
				group[Math.min(group.length - 1, Math.floor(pick * group.length))];
			if (attribute) {
				const room = MAX_TENTHS - Math.round(p.values[attribute] * 10);
				const tenths = Math.min(gainTenths, Math.max(0, room));
				if (tenths > 0) gains.push({ playerId: p.playerId, attribute, tenths });
			}
		}
		if (team && length > 0) {
			const state = input.states.get(p.playerId) ?? freshState();
			const p1 = Math.min(
				1,
				PAID_TRAINING.injuryChance *
					injuryHazard(state.fitness, p.values.injuryProneness),
			);
			if (hurt < p1) injuries.push({ playerId: p.playerId, matches: length });
		}
	}
	return { gains, injuries };
}

/**
 * Whether an AI coach wants a session: he has a session left this season (`used` = those he already
 * bought), keeps the reserve after paying (`points - price >= aiReserveStakes x B x w`) and the
 * chance roll passes (one draw, taken only when the limit and the reserve allow it). The part of
 * aiChoice that needs no squad: a caller can drop the other coaches before loading squads, then call
 * aiChoice with a new rng of the same seed.
 */
export function aiWantsSession(
	input: { points: number; tier: number; used: number },
	rng: Rng,
): boolean {
	if (sessionsLeft(input.used) === 0) return false;
	const reserve =
		PAID_TRAINING.aiReserveStakes * COACH_POINTS.base * matchWeight(input.tier);
	if (input.points - sessionPrice(input.tier) < reserve) return false;
	return rng() < PAID_TRAINING.aiSessionChance;
}

/**
 * Decision of an AI coach for one session key: null unless he wants a session (aiWantsSession, the
 * first draw) and somebody can be trained. Then team (random area except
 * goalkeeping) or individual (random available player of the best eleven by overall, the area of
 * his position) with equal chance.
 */
export function aiChoice(
	input: {
		points: number;
		tier: number;
		/** Sessions he bought this season. */
		used: number;
		squad: readonly TrainingPlayer[];
		states: TrainingStates;
	},
	rng: Rng,
): TrainingChoice | null {
	if (!aiWantsSession(input, rng)) return null;
	const kindRoll = rng();
	const pickRoll = rng();
	if (kindRoll < 0.5) {
		const areas = TRAINING_AREAS.filter((a) => a !== "goalkeeping");
		const area =
			areas[Math.min(areas.length - 1, Math.floor(pickRoll * areas.length))];
		if (!area) return null;
		const choice: TrainingChoice = { kind: "team", area };
		return trainees(input.squad, input.states, choice).length > 0
			? choice
			: null;
	}
	const best = input.squad
		.filter(
			(p) => (input.states.get(p.playerId) ?? freshState()).injuredFor === 0,
		)
		.sort((a, b) => b.overall - a.overall || a.playerId - b.playerId)
		.slice(0, 11);
	const player =
		best[Math.min(best.length - 1, Math.floor(pickRoll * best.length))];
	if (!player) return null;
	return {
		kind: "individual",
		area: POSITION_AREA[player.position],
		playerId: player.playerId,
	};
}
