// Yearly development of one player: age, season ratings, coach and training focus turn into
// attribute deltas on the 1-99.9 scale. Pure and deterministic given the Rng.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import {
	ATTRIBUTE_IDS,
	type AttributeId,
	aggregateAttributes,
	DEVELOPING_SHARE,
	type PlayerAttributeValues,
	type Position,
} from "./attributes";
import type { Rng } from "./rng";

/** Sub-stream key for `deriveSeed(gameId, STREAM_DEVELOPMENT, seasonNo, playerId)`. */
export const STREAM_DEVELOPMENT = 20;

export const TRAINING_FOCUS_IDS = [
	"balanced",
	"attack",
	"creativity",
	"defense",
	"physical",
	"goalkeeping",
] as const;

export type TrainingFocus = (typeof TRAINING_FOCUS_IDS)[number];

/** A training area: a focus other than `balanced` (shared by the free focus and paid training). */
export type TrainingArea = Exclude<TrainingFocus, "balanced">;

type TrainingGroup = TrainingArea;

/** Attribute groups of the training focus (injuryProneness never develops). */
export const TRAINING_GROUPS: Record<TrainingGroup, readonly AttributeId[]> = {
	attack: ["finishing", "shooting", "penalties", "heading"],
	creativity: ["passing", "keyPassing", "dribbling"],
	defense: ["tackling", "interceptions", "duels", "marking"],
	physical: ["pace", "stamina", "discipline"],
	goalkeeping: ["shotStopping", "penaltySaving", "sweeping"],
};

/** The 17 attributes that develop, in ATTRIBUTE_IDS order (the order of the rng draws). */
export const DEVELOPING_ATTRIBUTES: readonly AttributeId[] =
	ATTRIBUTE_IDS.filter((id) => id !== "injuryProneness");

export const DEVELOPMENT_MODEL = {
	/** Age (full years on `<season year>-07-01`) assumed when the birth date is unknown. */
	unknownAge: 27,
	/** Age <= youngMaxAge: U(youngRange). */
	youngMaxAge: 23,
	youngRange: [1, 3],
	/**
	 * Age <= youngMaxAge with a known potential: the yearly gain that reaches it on the birthday after
	 * youngMaxAge, at most prospectMaxGain per attribute, + U(prospectNoise).
	 */
	prospectMaxGain: 3.5,
	prospectNoise: [-1, 1],
	/** Age <= primeMaxAge (and > youngMaxAge): U(primeRange). */
	primeMaxAge: 29,
	primeRange: [-0.5, 0.5],
	/** Older: pace and stamina decline faster than the rest. */
	oldPhysicalRange: [-3, -1],
	oldOtherRange: [-1, -1 / 3],
	oldPhysicalAttributes: ["pace", "stamina"] as readonly AttributeId[],
	/** Rating bonus: average rating above the threshold, one step per started 0.1. */
	ratingThreshold: 6.7,
	ratingStep: 0.1,
	ratingStepBonus: 0.5,
	ratingMaxBonus: 2,
	minRatedApps: 10,
	/** Share of the positive deltas outside the focus group that training moves into it. */
	trainingShare: 0.5,
	/** Limit of the delta of one attribute in one season. */
	maxDelta: 4,
	minValue: 1,
	maxValue: 99.9,
	/** Age is counted on this day of the season year. */
	ageOnDate: "-07-01",
	/** Coach offset of the best coach of a league (+) and the worst (-) (coachDevelopmentOffsets). */
	coachMax: 1,
} as const;

/**
 * Development coach offset per club id: within each league the coaches are ranked by their
 * season result (seasonSquadResults: result over the squad part of the expected score), ascending
 * with mid-ranks for ties (1 = weakest), and mapped linearly to coachMax x [-1, 1]: offset =
 * coachMax x (2 (rank - 1) / (n - 1) - 1). The median coach gets 0, the offsets of a league sum to
 * 0, a league of one coach gives 0. Neither the tier nor the accumulated points play a part.
 */
export function coachDevelopmentOffsets(
	seats: { clubId: number; league: number; seasonResult: number }[],
	coachMax: number = DEVELOPMENT_MODEL.coachMax,
): Map<number, number> {
	const out = new Map<number, number>();
	const leagues = new Map<number, typeof seats>();
	for (const s of seats) {
		const list = leagues.get(s.league) ?? [];
		list.push(s);
		leagues.set(s.league, list);
	}
	for (const list of leagues.values()) {
		const n = list.length;
		const sorted = [...list].sort((a, b) => a.seasonResult - b.seasonResult);
		let i = 0;
		while (i < n) {
			let j = i;
			while (
				j + 1 < n &&
				sorted[j + 1]?.seasonResult === sorted[i]?.seasonResult
			) {
				j++;
			}
			// Ranks i + 1 .. j + 1 share their mean.
			const rank = (i + j) / 2 + 1;
			const offset = n === 1 ? 0 : coachMax * ((2 * (rank - 1)) / (n - 1) - 1);
			for (let k = i; k <= j; k++) {
				const s = sorted[k];
				if (s) out.set(s.clubId, offset);
			}
			i = j + 1;
		}
	}
	return out;
}

/** Attribute group (training area) that earns the rating bonus, by position. */
export const POSITION_AREA: Record<Position, TrainingGroup> = {
	Goalkeeper: "goalkeeping",
	Defender: "defense",
	Midfielder: "creativity",
	Attacker: "attack",
};

/** Full years on `<seasonYear>-07-01`; null when the birth date is missing or unreadable. */
export function ageAt(
	birthDate: string | null,
	seasonYear: number,
): number | null {
	if (!birthDate) return null;
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate);
	if (!m) return null;
	const [by, bm, bd] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const ref = DEVELOPMENT_MODEL.ageOnDate.slice(1).split("-").map(Number);
	const [rm, rd] = [ref[0] ?? 7, ref[1] ?? 1];
	let age = seasonYear - by;
	if (bm > rm || (bm === rm && bd > rd)) age -= 1;
	return age;
}

export type DevelopPlayerInput = {
	values: PlayerAttributeValues;
	position: Position;
	age: number | null;
	ratedApps: number;
	/** Average rating on the 6.0-10 scale (null: none). */
	avgRating: number | null;
	/** Offset of the club's coach from coachDevelopmentOffsets, in [-1, 1]. */
	coachOffset: number;
	/** Share of the season steps per training focus; missing or balanced = no shift. */
	focusShares: Partial<Record<TrainingFocus, number>>;
	/** Overall to reach at 24; missing or null: every youngster grows alike (youngRange). */
	potential?: number | null;
	/** Overall before the season, read only with a potential; missing: computed from `values`. */
	overall?: number;
};

export type DevelopPlayerResult = {
	values: PlayerAttributeValues;
	/** Delta actually applied (after the clamp to [1, 99.9]), on the 0.1 grid. */
	deltas: Record<AttributeId, number>;
};

const uniform = (rng: Rng, [lo, hi]: readonly [number, number]) =>
	lo + rng() * (hi - lo);

/** Rating bonus (same for every attribute of the position group). */
function ratingBonus(ratedApps: number, avgRating: number | null): number {
	const m = DEVELOPMENT_MODEL;
	if (avgRating === null || ratedApps < m.minRatedApps) return 0;
	const steps = Math.floor(
		(avgRating - m.ratingThreshold) / m.ratingStep + 1e-9,
	);
	return Math.min(m.ratingMaxBonus, Math.max(0, m.ratingStepBonus * steps));
}

/** Yearly gain per attribute that takes a prospect to his potential by 24, in [0, prospectMaxGain]. */
function prospectGain(
	input: DevelopPlayerInput,
	potential: number,
	age: number,
): number {
	const m = DEVELOPMENT_MODEL;
	const { values, position } = input;
	const overall =
		input.overall ?? aggregateAttributes(values, position).overall;
	const perYear = Math.max(0, potential - overall) / (m.youngMaxAge + 1 - age);
	return Math.min(m.prospectMaxGain, perYear / DEVELOPING_SHARE[position]);
}

/** Attribute deltas of one player for one season; one rng draw per developing attribute. */
export function developPlayer(
	input: DevelopPlayerInput,
	rng: Rng,
): DevelopPlayerResult {
	const m = DEVELOPMENT_MODEL;
	const age = input.age ?? m.unknownAge;
	const bonus = ratingBonus(input.ratedApps, input.avgRating);
	const bonusGroup = TRAINING_GROUPS[POSITION_AREA[input.position]];
	const potential = input.potential ?? null;
	const gain =
		potential !== null && age <= m.youngMaxAge
			? prospectGain(input, potential, age)
			: null;

	// 1-3: age, ratings, coach (before training and the limit).
	const raw = {} as Record<AttributeId, number>;
	for (const id of ATTRIBUTE_IDS) raw[id] = 0;
	for (const id of DEVELOPING_ATTRIBUTES) {
		let d: number;
		if (gain !== null) d = gain + uniform(rng, m.prospectNoise);
		else if (age <= m.youngMaxAge) d = uniform(rng, m.youngRange);
		else if (age <= m.primeMaxAge) d = uniform(rng, m.primeRange);
		else
			d = uniform(
				rng,
				m.oldPhysicalAttributes.includes(id)
					? m.oldPhysicalRange
					: m.oldOtherRange,
			);
		if (bonusGroup.includes(id)) d += bonus;
		raw[id] = d + input.coachOffset;
	}

	// 4: training moves a share of the positive deltas outside the group into the group. Every
	// focus takes its pool from the deltas before training, so the order of the focuses does not
	// matter; the shifts are applied together.
	const before = { ...raw };
	for (const focus of TRAINING_FOCUS_IDS) {
		if (focus === "balanced") continue;
		const share = input.focusShares[focus] ?? 0;
		if (!(share > 0)) continue;
		const group = TRAINING_GROUPS[focus];
		const donors = DEVELOPING_ATTRIBUTES.filter(
			(id) => !group.includes(id) && before[id] > 0,
		);
		const positive = donors.reduce((s, id) => s + before[id], 0);
		if (positive <= 0) continue;
		const pool = m.trainingShare * share * positive;
		for (const id of donors) raw[id] -= (pool * before[id]) / positive;
		for (const id of group) raw[id] += pool / group.length;
	}

	// 5: limit of the delta, then of the value; both on the 0.1 grid (tenths are exact integers).
	const values = { ...input.values };
	const deltas = {} as Record<AttributeId, number>;
	for (const id of ATTRIBUTE_IDS) deltas[id] = 0;
	for (const id of DEVELOPING_ATTRIBUTES) {
		const old = input.values[id];
		const capped = Math.max(-m.maxDelta, Math.min(m.maxDelta, raw[id]));
		const oldTenths = Math.round(old * 10);
		const newTenths = Math.max(
			Math.round(m.minValue * 10),
			Math.min(Math.round(m.maxValue * 10), Math.round((old + capped) * 10)),
		);
		values[id] = newTenths / 10;
		deltas[id] = (newTenths - oldTenths) / 10;
	}
	return { values, deltas };
}
