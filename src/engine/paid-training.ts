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
 * after any change here). priceShare 0.125 and teamChance 0.05 are the owner's numbers.
 * Measured 2026-12-18 (generated squads, seeds 1 / 2 / 3, all gates PASS):
 * - AI coaches: 2.9-3.0 sessions per coach and season (gate 2-8); median coach points of B after
 *   season 10 are 57-82% of A per tier 1-4 (gate >= 50%; at the start values gain 0.5 / 1.0 and
 *   chance 0.1 it was 52-73% and fell by several points every season); points std and immediate
 *   relegations equal A within noise (immediate 32-36% in A and B); mean overall of B at most +0.3
 *   above A; lowest balance after paying 0.00-0.06 (never below zero).
 * - A club that trains at every step it can afford (45 sessions a season): after season 1 best
 *   eleven rating + coach offset -0.3 against A (the points it paid are felt at once), after
 *   season 10 +1.13 / +0.84 / +1.00 (mean of tiers 1-4, gate > 0; seed 1 per tier +0.1 / +0.3 /
 *   +1.8 / +2.3: it pays clearly only in tiers 3-4, where the zero protection shields losses),
 *   squad overall +0.9 / +0.7 / +0.9 (gate <= +5). At gains 0.5 / 1.0 the same sum was +0.3 ..
 *   +0.9 and negative in tiers 1-2.
 * Team gain is half the individual gain, so the starters' expected gain per session is about equal
 * (11 x 0.05 x 1.2 = 0.66 against 0.3 x 2.4 = 0.72).
 *
 * Meaning of the fields:
 * - priceShare: price of a session as a share of the stakes B x w of a match of the tier.
 * - teamChance / individualChance: chance that a trained player improves.
 * - teamGain / individualGain: gain of one attribute in attribute points.
 * - injuryChance: injury chance per trained player of a team session at hazard 1.
 * - aiReserveStakes: an AI coach keeps this many stakes (B x w) after paying.
 * - aiSessionChance: chance per league step that an AI coach with a surplus trains.
 */
export const PAID_TRAINING = {
	priceShare: 0.125,
	teamChance: 0.05,
	individualChance: 0.3,
	teamGain: 1.2,
	individualGain: 2.4,
	injuryChance: 0.01,
	aiReserveStakes: 3,
	aiSessionChance: 0.07,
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
 * Whether an AI coach wants a session: he keeps the reserve after paying (`points - price >=
 * aiReserveStakes x B x w`) and the chance roll passes (one draw, taken only when the reserve is
 * kept). The part of aiChoice that needs no squad: a caller can drop the other coaches before
 * loading squads, then call aiChoice with a new rng of the same seed.
 */
export function aiWantsSession(
	input: { points: number; tier: number },
	rng: Rng,
): boolean {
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
