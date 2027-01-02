// Generations of players (FR-042, issue #86): the potential of a youngster and its stars, who
// retires in the summer and the academy players each club gets.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import { HEADING_Z_WEIGHT, SCALE_MAX, SCALE_MIN } from "./attribute-draws";
import {
	type AttributeId,
	aggregateAttributes,
	DEVELOPING_SHARE,
	type PlayerAttributes,
	type PlayerAttributeValues,
	type Position,
	round1,
} from "./attributes";
import { bestEleven } from "./club-strength";
import { drawHeight, HEIGHT_MODEL } from "./height";
import { deriveSeed } from "./live-match";
import {
	ageAt,
	DEVELOPING_ATTRIBUTES,
	DEVELOPMENT_MODEL,
} from "./player-development";
import { createRng, gaussian, type Rng } from "./rng";
import { TRANSFERS } from "./transfers";

/** Sub-stream keys for `deriveSeed(gameId, STREAM_..., seasonNo, playerId | clubId)`. */
export const STREAM_POTENTIAL = 23;
export const STREAM_RETIREMENT = 24;
export const STREAM_ACADEMY = 25;

type Range = readonly [number, number];

const MATURE_AGE = DEVELOPMENT_MODEL.youngMaxAge + 1;

/**
 * Parameters of the generations; ages are full years on 1 July of the season that starts (ageAt).
 * academy.potential and the talents were tuned with `npm run generations:report`; rerun it and
 * `npm run transfers:report` after any change here.
 * Measured 2026-12-24 (20 seasons, 15 runs, default squad source; potentials tuned on seeds 1-3,
 * checked on 4-6; mean over the six seeds, their range in brackets), all six PASS:
 * - Best elevens of tiers 1-5 in seasons 16-20 against season 1 (gate +-4): +2.4 (2.2 to 2.5),
 *   -0.7 (-0.8 to -0.5), +0.7 (0.6 to 0.9), -1.6 (-1.7 to -1.3), +0.2 (0.1 to 0.3); about 0.5
 *   between the runs of a seed.
 * - Their mean age 27.4-28.5 (gate 24-29), from 25-26 in season 1; without generations over 40.
 * - Transfers per AI coach and season 0.40 (0.394 to 0.401), in seasons 16-20 0.40 (0.392 to 0.409;
 *   gate >= 0.35 for both).
 * - Immediate relegations of promoted clubs +0.5 pp against no generations (-1.4 to +1.5, gate +3).
 * Measured 2026-12-29 with one market for England and Spain (seeds 1-3), all PASS: best elevens of
 * tiers 1-5 +3.3 to +3.5, -2.4 to -2.3, +1.6 to +1.7, -0.7 to -0.6, +2.0 to +2.1; age 27.9-28.6;
 * 0.40 transfers per AI coach and season, 0.41-0.42 in seasons 16-20; immediate relegations -1.4 to
 * -0.4 pp. By country (no gate) the Spanish tier 2 falls the most, -4.4 to -4.2.
 *
 * Meaning of the fields:
 * - prospectMaxAge: last age with stars and growth towards the potential.
 * - matureAge: the birthday on which the potential is to be reached.
 * - stars: lowest overall of 2, 3, 4 and 5 stars.
 * - worldGain: yearly gain per attribute of the youngsters already in the world, N(mean, sd) cut
 *   symmetrically at prospectMaxGain, so the mean stays that of DEVELOPMENT_MODEL.youngRange.
 * - academy.ages: uniform.
 * - academy.perClub: players a summer, uniform; tiers 1-4 and the pool.
 * - academy.potential: by tier, N(mean, sd) but never below min, the p10 of the players aged 24-29.
 *   With their median as the mean and sd (p90 - median) / 1.28 the best elevens rose by 6 to 11 in
 *   20 seasons (growth passes the potential). The narrow spread below tier 1 also keeps the points
 *   in tier 1: its coaches pay most for players from lower leagues, whose sellers get little.
 *   Overall of the 24-29 year olds measured 2026-12-24 in a career's season 1 (p10 / median / p90): 20.4 / 38.9 / 69.0,
 *   14.6 / 38.7 / 64.5, 10.0 / 29.0 / 53.1, 8.8 / 25.9 / 47.8, 7.6 / 12.0 / 37.5.
 * - academy.talentChance, talent: a talent of any tier draws from N(talent.mean, talent.sd) instead.
 * - academy.maxPotential: highest potential; the measured p99 of tier 1 is 86, and above about 90
 *   attributes reach the end of the scale before the overall reaches the potential.
 * - academy.gapShare: the start overall is below the potential by U(gapShare) of the most he can
 *   gain by age until matureAge.
 * - academy.maxGapOfPotential: limit of that gap as a share of the potential.
 * - academy.maxYearlyGain: most an attribute gains by age in a season.
 * - academy.attributeSd: spread of an attribute around the profile of the position.
 * - retirement.chance: by age from firstAge on; certain from certainAge.
 * - retirement.regularApps, regularFactor: a player with that many rated appearances in the finished
 *   season retires less often.
 * - retirement.longInjury, injuryFactor: one with that many matches still to miss more often.
 * - background.*: clubs outside the market, whose academies follow their standing (academyShift).
 * - background.referenceOffset: strength offset with the mean of tier 1, that of the strongest
 *   background league on generated squads: no background league has better academies than tier 1.
 * - background.perOffsetPoint: points off the mean for every point of strength offset above it.
 * - background.placeRange: points added for the first club of 2024/25 and taken off the last one,
 *   linear in between; in the pool times the width of its strength ramp.
 * - background.minPotential: the lowest potential, that of tier 5 (GENERATIONS.academy.potential).
 *   Measured 2027-01-02 with `generations:report --background` (20 seasons, 15 runs; tuned on seeds
 *   1-3, checked on 4-6, all PASS), best elevens of seasons 16-20 against season 1, range over the
 *   six seeds, without the standing -> with it. Every league generated: Italy -2.4 to -2.1 -> -2.2
 *   to -1.8, Germany -0.6 to -0.4 -> -1.2 to -0.9, France +0.5 to +0.9 -> -1.6 to -1.1, Netherlands
 *   +1.4 to +2.1 -> -1.2 to -0.5, Portugal +1.4 to +1.6 -> -1.1 to -0.9, pool +6.5 to +6.6 -> -0.9.
 *   Only England real: +4.4 to +8.8 in the leagues and +13.4 in the pool -> -0.6 to +0.8 and +0.2 to
 *   +0.3. Italy, France and the Netherlands real too: Italy +2.5 to +2.8 -> -3.3 to -3.0 (the
 *   largest), France -1.5 to -0.9, Netherlands -1.0 to -0.5.
 *   Spread of the clubs 36-74% of season 1 in the leagues and 32-36% in the pool -> 77-119% and
 *   97-103%; their order (rank correlation with season 1) -0.1 to 0.5 -> 0.63 to 0.93.
 *   One point of offset takes about one point off a best eleven, and one point of potential moves it
 *   by about 0.85. 1.0 per point fits generated squads alone better, but takes real ones, which lose
 *   1.4 to 2.7 points more, out of the gate.
 */
export const GENERATIONS = {
	prospectMaxAge: DEVELOPMENT_MODEL.youngMaxAge,
	matureAge: MATURE_AGE,
	stars: [30, 45, 60, 75],
	worldGain: { mean: 2, sd: 0.75 },
	academy: {
		ages: [16, 18] as Range,
		perClub: { league: [2, 3] as Range, pool: [1, 2] as Range },
		potential: {
			1: { mean: 52.5, sd: 9, min: 20 },
			2: { mean: 40, sd: 8, min: 14.5 },
			3: { mean: 29, sd: 7.5, min: 10 },
			4: { mean: 28, sd: 7.5, min: 9 },
			5: { mean: 14, sd: 10, min: 7.5 },
		} as Record<number, { mean: number; sd: number; min: number }>,
		talentChance: 0.01,
		talent: { mean: 68, sd: 6 },
		maxPotential: 90,
		gapShare: [0.6, 1] as Range,
		maxGapOfPotential: 0.35,
		maxYearlyGain: DEVELOPMENT_MODEL.prospectMaxGain,
		attributeSd: 8,
	},
	retirement: {
		firstAge: 33,
		chance: [0.1, 0.18, 0.28, 0.4, 0.52, 0.65, 0.8],
		certainAge: 40,
		regularApps: 20,
		regularFactor: 0.5,
		longInjury: 8,
		injuryFactor: 1.5,
	},
	background: {
		referenceOffset: 1,
		perOffsetPoint: 0.8,
		placeRange: 7,
		minPotential: 7.5,
	},
};

/** Tier of the pool groups. */
const POOL_TIER = 5;

/**
 * Mean of attribute minus overall by position (class: minus overall as well, here on top of the
 * potential). Measured 2026-12-24 over the 5192 players of a career's season 1; the injury
 * proneness does not depend on the overall and is drawn around 50.
 */
const ACADEMY_PROFILE: Record<
	Position,
	Record<Exclude<AttributeId, "injuryProneness"> | "class", number>
> = {
	Goalkeeper: {
		finishing: 10.4,
		shooting: 9.3,
		penalties: 9.8,
		heading: 11.6,
		passing: 2.9,
		keyPassing: 4.5,
		dribbling: 3.4,
		tackling: 2.6,
		interceptions: 8.5,
		duels: 2.6,
		marking: 10.5,
		shotStopping: 1.6,
		penaltySaving: 1.6,
		sweeping: 1.5,
		pace: 5.7,
		stamina: 5.4,
		discipline: 16.7,
		class: -2.4,
	},
	Defender: {
		finishing: -0.7,
		shooting: 0.4,
		penalties: -0.3,
		heading: 6.7,
		passing: 0.4,
		keyPassing: -0.9,
		dribbling: 0.7,
		tackling: 1.0,
		interceptions: 0.3,
		duels: 0.7,
		marking: 6.1,
		shotStopping: 5.0,
		penaltySaving: 5.0,
		sweeping: 5.0,
		pace: 1.5,
		stamina: 1.2,
		discipline: 14.2,
		class: -3.9,
	},
	Midfielder: {
		finishing: 0.1,
		shooting: 1.9,
		penalties: 0.3,
		heading: 7.7,
		passing: 2.2,
		keyPassing: 0.5,
		dribbling: 2.1,
		tackling: 2.2,
		interceptions: 2.0,
		duels: 1.9,
		marking: 8.1,
		shotStopping: 6.8,
		penaltySaving: 7.1,
		sweeping: 7.2,
		pace: 2.8,
		stamina: 3.1,
		discipline: 16.1,
		class: -2.5,
	},
	Attacker: {
		finishing: 1.6,
		shooting: 2.3,
		penalties: 2.0,
		heading: 9.1,
		passing: 2.0,
		keyPassing: 0.6,
		dribbling: 2.1,
		tackling: 2.5,
		interceptions: 2.7,
		duels: 2.3,
		marking: 8.4,
		shotStopping: 7.4,
		penaltySaving: 7.3,
		sweeping: 7.4,
		pace: 3.0,
		stamina: 3.9,
		discipline: 15.2,
		class: -2.8,
	},
};

/** Position shares of a normal squad (same measurement as ACADEMY_PROFILE). */
const POSITION_SHARES: Record<Position, number> = {
	Goalkeeper: 0.11,
	Defender: 0.32,
	Midfielder: 0.33,
	Attacker: 0.24,
};

const POSITIONS = Object.keys(POSITION_SHARES) as Position[];

const clip = (x: number, lo: number, hi: number) =>
	Math.min(hi, Math.max(lo, x));

const uniform = (rng: Rng, [lo, hi]: Range) => lo + rng() * (hi - lo);

const uniformInt = (rng: Rng, [lo, hi]: Range) =>
	lo + Math.floor(rng() * (hi - lo + 1));

/** Birth date used for ages: an unknown one is that of a player aged unknownAge on 1 July 2024. */
export function birthDateOrAssumed(date: string | null): string {
	return date !== null && ageAt(date, 2024) !== null
		? date
		: `${2024 - DEVELOPMENT_MODEL.unknownAge}-07-01`;
}

/**
 * Potential of a player already in the world: a prospect keeps gaining worldGain a year until
 * matureAge, an older one (or of unknown age) is what he is.
 */
export function drawPotential(
	player: { overall: number; age: number | null; position: Position },
	rng: Rng,
): number {
	const { overall, age, position } = player;
	if (age === null || age > GENERATIONS.prospectMaxAge) return overall;
	const { mean, sd } = GENERATIONS.worldGain;
	const spread = DEVELOPMENT_MODEL.prospectMaxGain - mean;
	const gain = mean + clip(sd * gaussian(rng), -spread, spread);
	const years = GENERATIONS.matureAge - age;
	return round1(
		Math.min(SCALE_MAX, overall + years * gain * DEVELOPING_SHARE[position]),
	);
}

/** Stars 1-5 of a player; the growth can pass the potential, so the higher of the two counts. */
export function potentialStars(potential: number, overall: number): number {
	const best = Math.max(potential, overall);
	return 1 + GENERATIONS.stars.filter((from) => best >= from).length;
}

export type RetirementInput = {
	/** Full years on 1 July of the season that starts (null: DEVELOPMENT_MODEL.unknownAge). */
	age: number | null;
	/** Rated appearances in the finished season. */
	ratedApps: number;
	/** Matches he still has to miss. */
	injuredFor: number;
};

/** Whether the player ends his career this summer; one rng draw. */
export function retires(input: RetirementInput, rng: Rng): boolean {
	const r = GENERATIONS.retirement;
	const age = input.age ?? DEVELOPMENT_MODEL.unknownAge;
	const draw = rng();
	if (age >= r.certainAge) return true;
	let chance = r.chance[age - r.firstAge] ?? 0;
	if (input.ratedApps >= r.regularApps) chance *= r.regularFactor;
	if (input.injuredFor >= r.longInjury) chance *= r.injuryFactor;
	return draw < chance;
}

/**
 * Rated appearances with those of the clubs that play no matches (the European pool): the best eleven
 * of each counts as its regular players, so that they retire like regulars of a league.
 */
export function withPoolRegulars(
	ratedApps: ReadonlyMap<number, number>,
	squads: ReadonlyMap<number, PlayerAttributes[]>,
	poolClubs: Iterable<number>,
): Map<number, number> {
	const out = new Map(ratedApps);
	for (const clubId of poolClubs) {
		for (const p of bestEleven(squads.get(clubId) ?? [])) {
			out.set(p.playerId, GENERATIONS.retirement.regularApps);
		}
	}
	return out;
}

/** An academy player before he gets an id and a name. */
export type AcademyPlayer = Omit<
	PlayerAttributes,
	"playerId" | "name" | "clubId"
> & {
	/** 1-based number within the club's intake. */
	no: number;
	age: number;
	birthDate: string;
	heightCm: number;
	potential: number;
};

/** Birth date of a player aged `age` on 1 July of the season year, uniform over the year. */
function drawBirthDate(age: number, seasonYear: number, rng: Rng): string {
	const day = 2 + Math.floor(rng() * 365);
	return new Date(Date.UTC(seasonYear - age - 1, 6, day))
		.toISOString()
		.slice(0, 10);
}

/**
 * What the academy of a club outside the market follows: without transfers its own juniors alone
 * keep the strength of its league and its place among the clubs.
 */
export type AcademyStanding = {
	/** Strength offset of its squads in this career on the scale of generated ones (squadLevelOffset). */
	strengthOffset: number;
	/** Its place of 2024/25 in the league, or its number in the European pool; never changes. */
	position: number;
	/** Clubs of that league or pool. */
	clubs: number;
	/** Width of the strength ramp of the clubs: EUROPE_POOL.strengthSpread, 1 for a league. */
	spread: number;
};

/** Points added to the mean potential of the tier for a club of this standing. */
export function academyShift(standing: AcademyStanding): number {
	const b = GENERATIONS.background;
	const { strengthOffset, position, clubs, spread } = standing;
	// 1 for the first club, -1 for the last one: 0 on average, so the mean follows from the offset.
	const ramp = clubs > 1 ? 1 - (2 * (position - 1)) / (clubs - 1) : 0;
	return (
		b.perOffsetPoint * (b.referenceOffset - strengthOffset) +
		b.placeRange * spread * ramp
	);
}

/** `shift` moves the level of the tier (academyShift), not the talents. */
function drawAcademyPotential(tier: number, shift: number, rng: Rng): number {
	const a = GENERATIONS.academy;
	const level = a.potential[tier];
	if (!level) throw new Error(`generations: no potential for tier ${tier}`);
	const own = { mean: level.mean + shift, sd: level.sd };
	const { mean, sd } = rng() < a.talentChance ? a.talent : own;
	const min =
		shift === 0
			? level.min
			: Math.max(level.min + shift, GENERATIONS.background.minPotential);
	return round1(clip(mean + sd * gaussian(rng), min, a.maxPotential));
}

/**
 * The 18 attributes and class of an academy player with the given start overall: profile of the
 * position plus noise, heading by height as in headingPercentile, all developing attributes shifted
 * together until the overall is on target. The class never develops, so it is that of the grown
 * player: around the potential and never above it (a higher one could pass the start overall alone).
 */
function academyValues(
	player: {
		position: Position;
		heightCm: number;
		potential: number;
		overall: number;
	},
	rng: Rng,
): PlayerAttributeValues {
	const { position, heightCm, potential, overall } = player;
	const profile = ACADEMY_PROFILE[position];
	const height = HEIGHT_MODEL[position];
	const noise = () => GENERATIONS.academy.attributeSd * gaussian(rng);
	const scaled = (x: number) => round1(clip(x, SCALE_MIN, SCALE_MAX));

	const base = {} as PlayerAttributeValues;
	for (const id of DEVELOPING_ATTRIBUTES) {
		base[id] = overall + profile[id as keyof typeof profile] + noise();
	}
	base.heading += (HEADING_Z_WEIGHT * (heightCm - height.mean)) / height.sd;
	base.injuryProneness = scaled(50 + noise());
	base.class = scaled(Math.min(potential, potential + profile.class + noise()));

	const shifted = (shift: number): PlayerAttributeValues => {
		const values = { ...base };
		for (const id of DEVELOPING_ATTRIBUTES) {
			values[id] = scaled(base[id] + shift);
		}
		return values;
	};
	// The overall never falls when the shift grows: bisection, far below the 0.1 grid.
	let lo = -SCALE_MAX;
	let hi = SCALE_MAX;
	for (let i = 0; i < 16; i++) {
		const mid = (lo + hi) / 2;
		if (aggregateAttributes(shifted(mid), position).overall < overall) lo = mid;
		else hi = mid;
	}
	return shifted(hi);
}

/** Position drawn by what the squad, one player larger, misses to the shares of a normal squad. */
function drawPosition(counts: Record<Position, number>, rng: Rng): Position {
	const size = POSITIONS.reduce((sum, p) => sum + counts[p], 0) + 1;
	const missing = POSITIONS.map((p) =>
		Math.max(0, POSITION_SHARES[p] * size - counts[p]),
	);
	let left = rng() * missing.reduce((sum, m) => sum + m, 0);
	let drawn: Position = "Midfielder";
	for (const [i, position] of POSITIONS.entries()) {
		const weight = missing[i] ?? 0;
		if (weight === 0) continue;
		drawn = position;
		left -= weight;
		if (left < 0) break;
	}
	return drawn;
}

/**
 * The academy players a club gets in a summer, given its squad after the retirements: the drawn
 * number (perClub), more when the squad or a position is below the bounds of TRANSFERS.squad, never
 * past its maximum. Positions below their minimum are filled first. The number comes from the stream
 * of `seed`, every player from his own (seed, no).
 */
export function academyIntake(input: {
	tier: number;
	squad: readonly { position: Position }[];
	seasonYear: number;
	seed: number;
	/** Standing of a club outside the market, which its potentials follow; missing = its tier's. */
	standing?: AcademyStanding;
}): AcademyPlayer[] {
	const { tier, squad, seasonYear, seed, standing } = input;
	const shift = standing ? academyShift(standing) : 0;
	const a = GENERATIONS.academy;
	const bounds = TRANSFERS.squad;
	const counts: Record<Position, number> = {
		Goalkeeper: 0,
		Defender: 0,
		Midfielder: 0,
		Attacker: 0,
	};
	for (const p of squad) counts[p.position]++;
	const needed = POSITIONS.flatMap((p) =>
		Array.from<Position>({
			length: Math.max(0, bounds.positions[p] - counts[p]),
		}).fill(p),
	);
	const drawn = uniformInt(
		createRng(seed),
		tier === POOL_TIER ? a.perClub.pool : a.perClub.league,
	);
	const number = Math.min(
		Math.max(drawn, needed.length, bounds.min - squad.length),
		bounds.max - squad.length,
	);

	const out: AcademyPlayer[] = [];
	for (let no = 1; no <= number; no++) {
		const own = deriveSeed(seed, no);
		const rng = createRng(own);
		const position = needed[no - 1] ?? drawPosition(counts, rng);
		counts[position]++;
		const age = uniformInt(rng, a.ages);
		const birthDate = drawBirthDate(age, seasonYear, rng);
		const heightCm = drawHeight(position, `academy|${own}`);
		const potential = drawAcademyPotential(tier, shift, rng);
		const reachable =
			a.maxYearlyGain *
			DEVELOPING_SHARE[position] *
			(GENERATIONS.matureAge - age);
		const gap = Math.min(
			uniform(rng, a.gapShare) * reachable,
			a.maxGapOfPotential * potential,
		);
		const values = academyValues(
			{ position, heightCm, potential, overall: round1(potential - gap) },
			rng,
		);
		out.push({
			no,
			age,
			birthDate,
			position,
			minutes: 0,
			...aggregateAttributes(values, position),
			values,
			heightCm,
			potential,
		});
	}
	return out;
}

export type GenerationsInput = {
	/**
	 * Every club of the season that starts, with its new tier; a club outside the market also with its
	 * standing.
	 */
	clubs: readonly {
		clubId: number;
		tier: number;
		standing?: AcademyStanding;
	}[];
	/** Squad by club id. */
	squads: ReadonlyMap<number, readonly PlayerAttributes[]>;
	/** Age by player id on 1 July of seasonYear; a missing entry is an unknown age. */
	ages: ReadonlyMap<number, number | null>;
	/** Rated appearances in the finished season by player id (missing: 0). */
	ratedApps: ReadonlyMap<number, number>;
	/** Matches still to miss by player id (missing: 0). */
	injuredFor: ReadonlyMap<number, number>;
	/** Year of the season that starts. */
	seasonYear: number;
	/** Seed of a stream: STREAM_RETIREMENT by player id, STREAM_ACADEMY by club id. */
	seedOf: (stream: number, id: number) => number;
};

export type RetiredPlayer = {
	playerId: number;
	clubId: number;
	age: number;
	overall: number;
};

export type JoinedPlayer = AcademyPlayer & { clubId: number };

/**
 * The summer of all clubs: who retires, then each club's academy intake into what is left. Every
 * draw has its own seed, so the result (by club id, then player id or number) does not depend on the
 * order of the input, which is left unchanged.
 */
export function planGenerations(input: GenerationsInput): {
	retired: RetiredPlayer[];
	joined: JoinedPlayer[];
} {
	const retired: RetiredPlayer[] = [];
	const joined: JoinedPlayer[] = [];
	const clubs = [...input.clubs].sort((a, b) => a.clubId - b.clubId);
	for (const { clubId, tier, standing } of clubs) {
		const squad = [...(input.squads.get(clubId) ?? [])].sort(
			(a, b) => a.playerId - b.playerId,
		);
		const staying = squad.filter(({ playerId, overall }) => {
			const age = input.ages.get(playerId) ?? DEVELOPMENT_MODEL.unknownAge;
			const leaves = retires(
				{
					age,
					ratedApps: input.ratedApps.get(playerId) ?? 0,
					injuredFor: input.injuredFor.get(playerId) ?? 0,
				},
				createRng(input.seedOf(STREAM_RETIREMENT, playerId)),
			);
			if (leaves) retired.push({ playerId, clubId, age, overall });
			return !leaves;
		});
		const intake = academyIntake({
			tier,
			squad: staying,
			seasonYear: input.seasonYear,
			seed: input.seedOf(STREAM_ACADEMY, clubId),
			...(standing ? { standing } : {}),
		});
		for (const p of intake) joined.push({ clubId, ...p });
	}
	return { retired, joined };
}
