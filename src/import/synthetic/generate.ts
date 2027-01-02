// Synthetic squads and coaches for leagues without real squad data (openfootball only has clubs and fixtures).
// Pure module: no DB, no framework; deterministic from (clubKey, season). Baselines fitted to the real
// Premier League 2024/25 player stats (players >= 900 minutes), see SQUAD_MODEL.

import type { Counters, Position } from "~/engine/attributes";
import { drawHeight } from "~/engine/height";
import { createRng, type Rng } from "~/engine/rng";
import { FORMATIONS, type FormationId } from "~/engine/tactics";
import { COUNTRIES, type Country, NAME_POOLS } from "./names";
import { POOL_FOREIGNERS, peopleNamePool } from "./pool-people";

export type GeneratedPlayer = {
	sourceKey: string;
	firstName: string;
	lastName: string;
	/** "<Initial>. <LastName>" */
	name: string;
	/** ISO date, YYYY-MM-DD. */
	birthDate: string;
	nationality: string;
	position: Position;
	/** cm, drawn from drawHeight(position, sourceKey), outside the squad RNG stream. */
	heightCm: number;
	stats: { minutes: number; rating: number | null; counters: Counters };
};

export type GeneratedCoach = {
	firstName: string;
	lastName: string;
	name: string;
	nationality: string;
	birthDate: string;
	formation: FormationId;
};

/** Per-90 baselines of an average starter in one position. */
type PositionRates = {
	goals: number;
	/** Share of goals scored from penalties. */
	penaltyShare: number;
	shotsTotal: number;
	/** Share of shots on target. */
	shotsOnShare: number;
	assists: number;
	passesKey: number;
	passesTotal: number;
	dribblesSuccess: number;
	tackles: number;
	interceptions: number;
	blocks: number;
	duels: number;
	/** Share of duels won. */
	duelWinRate: number;
	dribblesPast: number;
	saves: number;
	goalsConceded: number;
	penaltySaved: number;
	foulsCommitted: number;
	yellowCards: number;
	yellowRedCards: number;
	redCards: number;
	/** Mean match rating of an average player. */
	rating: number;
};

type RoleSlots = { starters: number; rotation: number; reserves: number };

export type SquadModel = {
	/** Share of the squad in each position (sum 25). */
	slots: Record<Position, RoleSlots>;
	/** Club base (scaled z-score of league ppg, see clubBases) -> player quality. */
	teamEffect: number;
	/**
	 * Reference ppg spread (population sd of points per game): a league with this spread gets bases equal to
	 * the ppg z-scores; a tighter league (Championship) gets proportionally smaller bases.
	 */
	refPpgSd: number;
	/**
	 * Exponent of that scale: (league ppg sd / refPpgSd) ^ ppgSdExponent. Above 1 because the simulated
	 * points spread grows slower than the strength bases (noise floor of the attributes, percentile scale).
	 */
	ppgSdExponent: number;
	/**
	 * Quality offset by slot within the position: linear from rankRamp[0] (first slot) to rankRamp[1] (last slot).
	 * The same ramp in every club keeps the within-club spread out of the club means, so the strength spread
	 * between clubs follows teamEffect / ramp width and the noise stays small (high rank correlation).
	 */
	rankRamp: Record<Position, [number, number]>;
	/**
	 * Midfielder profile: even slots are holding (defense + midProfile, creativity and attack - midProfile),
	 * odd slots creative (the reverse), so a 4-2-3-1 finds both DMs and AMs among the best midfielders.
	 */
	midProfile: number;
	/** Individual quality noise (sd). */
	individualSd: number;
	/** How much of a trait follows overall quality (rest is independent noise of sd traitSd). */
	traitFollow: number;
	traitSd: number;
	/** Log-rate change per 1 sd of trait skill. */
	spread: {
		attack: number;
		creativity: number;
		defense: number;
		goalkeeping: number;
		discipline: number;
	};
	/**
	 * Noise of the season counters relative to Poisson / binomial (1 = Poisson). Below 1 the counts are
	 * under-dispersed (mean kept by stochastic rounding), so the attributes follow the hidden quality
	 * more closely than real stats do and club strength keeps the table order with a narrow spread.
	 */
	countNoise: number;
	/** Change of duel win rate and shot accuracy per 1 sd of skill. */
	duelWinSpread: number;
	shotAccuracySpread: number;
	/** Minutes share of club minutes by role: [min, min + range). */
	minutes: {
		starter: [number, number];
		rotation: [number, number];
		reserve: [number, number];
		/** Goalkeepers: first choice, backup, third. */
		keeperFirst: [number, number];
		keeperBackup: [number, number];
		keeperThird: [number, number];
	};
	rating: { perSkill: number; noiseSd: number; min: number; max: number };
	rates: Record<Position, PositionRates>;
	/** Coach formation weights. */
	formationWeights: Record<FormationId, number>;
};

/**
 * Fitted once to PL 2024/25 (dugout_player_season_stats, competition_season_id 2, >= 900 min):
 * per-90 means per position, 1118 goals and 1600 yellow cards in 380 matches (2.9 goals, 4.2 yellows per match).
 * Quality structure (teamEffect, refPpgSd, ppgSdExponent, rankRamp, midProfile, noise, countNoise, keeper minutes)
 * and formation weights tuned 2026-11-17 against calibration:report in the 7 generated leagues + PL
 * (scripts/calibrate-all.sh): coach formations move goals per match by up to +-1 between formations, so the weights
 * keep the league mixes close to each other.
 */
export const SQUAD_MODEL: SquadModel = {
	slots: {
		Goalkeeper: { starters: 1, rotation: 1, reserves: 1 },
		Defender: { starters: 4, rotation: 2, reserves: 2 },
		Midfielder: { starters: 4, rotation: 3, reserves: 1 },
		Attacker: { starters: 2, rotation: 2, reserves: 2 },
	},
	teamEffect: 0.18,
	refPpgSd: 0.48,
	ppgSdExponent: 2,
	rankRamp: {
		Goalkeeper: [0.4, -0.8],
		Defender: [1.2, -1.2],
		Midfielder: [1.2, -1.2],
		Attacker: [1.2, -1.2],
	},
	midProfile: 0.8,
	individualSd: 0.05,
	traitFollow: 0.7,
	traitSd: 0.08,
	spread: {
		attack: 0.3,
		creativity: 0.22,
		defense: 0.2,
		goalkeeping: 0.2,
		discipline: 0.25,
	},
	countNoise: 0.12,
	duelWinSpread: 0.035,
	shotAccuracySpread: 0.04,
	minutes: {
		starter: [0.55, 0.35],
		rotation: [0.2, 0.3],
		reserve: [0.02, 0.2],
		keeperFirst: [0.7, 0.1],
		keeperBackup: [0.2, 0.05],
		keeperThird: [0, 0.01],
	},
	rating: { perSkill: 0.18, noiseSd: 0.03, min: 6.0, max: 8.0 },
	rates: {
		Goalkeeper: {
			goals: 0,
			penaltyShare: 0,
			shotsTotal: 0,
			shotsOnShare: 0,
			assists: 0.011,
			passesKey: 0.04,
			passesTotal: 30.6,
			dribblesSuccess: 0,
			tackles: 0.04,
			interceptions: 0.01,
			blocks: 0,
			duels: 0.6,
			duelWinRate: 0.838,
			dribblesPast: 0,
			saves: 2.9,
			goalsConceded: 1.37,
			penaltySaved: 0.03,
			foulsCommitted: 0.03,
			yellowCards: 0.082,
			yellowRedCards: 0,
			redCards: 0.0011,
			rating: 7.03,
		},
		Defender: {
			goals: 0.04,
			penaltyShare: 0.02,
			shotsTotal: 0.39,
			shotsOnShare: 0.41,
			assists: 0.05,
			passesKey: 0.55,
			passesTotal: 49.7,
			dribblesSuccess: 0.39,
			tackles: 1.74,
			interceptions: 0.98,
			blocks: 0.6,
			duels: 7.8,
			duelWinRate: 0.566,
			dribblesPast: 0.5,
			saves: 0,
			goalsConceded: 0,
			penaltySaved: 0,
			foulsCommitted: 0.85,
			yellowCards: 0.198,
			yellowRedCards: 0.002,
			redCards: 0.0062,
			rating: 6.9,
		},
		Midfielder: {
			goals: 0.118,
			penaltyShare: 0.04,
			shotsTotal: 0.9,
			shotsOnShare: 0.46,
			assists: 0.118,
			passesKey: 1.21,
			passesTotal: 43.2,
			dribblesSuccess: 0.83,
			tackles: 2.2,
			interceptions: 0.88,
			blocks: 0.3,
			duels: 10.5,
			duelWinRate: 0.493,
			dribblesPast: 0.8,
			saves: 0,
			goalsConceded: 0,
			penaltySaved: 0,
			foulsCommitted: 1.4,
			yellowCards: 0.249,
			yellowRedCards: 0.003,
			redCards: 0.0048,
			rating: 6.96,
		},
		Attacker: {
			goals: 0.325,
			penaltyShare: 0.07,
			shotsTotal: 1.7,
			shotsOnShare: 0.54,
			assists: 0.165,
			passesKey: 1.3,
			passesTotal: 23.5,
			dribblesSuccess: 1.27,
			tackles: 1.08,
			interceptions: 0.33,
			blocks: 0.1,
			duels: 11.2,
			duelWinRate: 0.427,
			dribblesPast: 0.3,
			saves: 0,
			goalsConceded: 0,
			penaltySaved: 0,
			foulsCommitted: 1.05,
			yellowCards: 0.14,
			yellowRedCards: 0.002,
			redCards: 0.0025,
			rating: 6.97,
		},
	},
	formationWeights: {
		"4-4-2": 0.3,
		"4-3-3": 0.32,
		"4-2-3-1": 0.2,
		"4-5-1": 0.04,
		"3-5-2": 0.01,
		"3-4-3": 0.02,
		"5-3-2": 0.11,
	},
};

const POSITIONS: Position[] = [
	"Goalkeeper",
	"Defender",
	"Midfielder",
	"Attacker",
];

/** Share of squad players with the league country's nationality. */
const HOME_NATIONALITY_SHARE = 0.7;

// ---------- helpers ----------

/** FNV-1a 32-bit hash of a string, used as an RNG seed. */
function hashSeed(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/** Standard normal draw (Box-Muller). */
function normal(rng: Rng): number {
	const u = Math.max(rng(), 1e-12);
	return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/** Count draw with mean lambda: Poisson for small, rounded normal for large lambda. */
function count(rng: Rng, lambda: number): number {
	if (!(lambda > 0)) return 0;
	if (lambda < 30) {
		const limit = Math.exp(-lambda);
		let k = 0;
		let p = 1;
		do {
			k++;
			p *= rng();
		} while (p > limit);
		return k - 1;
	}
	return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * normal(rng)));
}

function binomial(rng: Rng, n: number, p: number): number {
	let k = 0;
	for (let i = 0; i < n; i++) if (rng() < p) k++;
	return k;
}

/** Count with mean lambda and noise sd = noise x sqrt(lambda); noise >= 1 is a Poisson draw. */
function noisyCount(rng: Rng, lambda: number, noise: number): number {
	if (noise >= 1) return count(rng, lambda);
	if (!(lambda > 0)) return 0;
	const x = lambda + Math.sqrt(lambda) * noise * normal(rng);
	return Math.max(0, Math.floor(x + rng()));
}

/** Successes out of n with rate p and noise sd = noise x binomial sd; noise >= 1 is a binomial draw. */
function noisyBinomial(rng: Rng, n: number, p: number, noise: number): number {
	if (noise >= 1) return binomial(rng, n, p);
	const x = n * p + Math.sqrt(n * p * (1 - p)) * noise * normal(rng);
	return Math.max(0, Math.min(n, Math.floor(x + rng())));
}

const clamp = (x: number, lo: number, hi: number) =>
	Math.max(lo, Math.min(hi, x));

const pick = <T>(rng: Rng, items: T[]): T =>
	items[Math.min(items.length - 1, Math.floor(rng() * items.length))] as T;

function isoDate(ms: number): string {
	return new Date(ms).toISOString().slice(0, 10);
}

/** Birth date giving an age in [minAge, maxAge + 1) on <season>-07-01. */
function birthDate(
	rng: Rng,
	season: number,
	minAge: number,
	maxAge: number,
): string {
	const ref = Date.UTC(season, 6, 1);
	const age = minAge + Math.floor(rng() * (maxAge - minAge));
	const days = Math.floor(rng() * 365);
	const d = new Date(ref);
	d.setUTCFullYear(d.getUTCFullYear() - age - 1);
	return isoDate(d.getTime() + (days + 1) * 86_400_000);
}

const isLeagueCountry = (country: string): country is Country =>
	(COUNTRIES as readonly string[]).includes(country);

/**
 * The country of the club for most people; the others come from the other league countries, in a
 * club of the European pool from POOL_FOREIGNERS.
 */
function pickNationality(rng: Rng, country: string): string {
	if (rng() < HOME_NATIONALITY_SHARE) return country;
	const from = isLeagueCountry(country) ? COUNTRIES : POOL_FOREIGNERS;
	return pick(
		rng,
		from.filter((c) => c !== country),
	);
}

function pickName(
	rng: Rng,
	nationality: string,
	taken?: Set<string>,
): { firstName: string; lastName: string } {
	const pool = isLeagueCountry(nationality)
		? NAME_POOLS[nationality]
		: peopleNamePool(nationality);
	let firstName = pick(rng, pool.first);
	let lastName = pick(rng, pool.last);
	for (let i = 0; i < 20 && taken?.has(`${firstName} ${lastName}`); i++) {
		firstName = pick(rng, pool.first);
		lastName = pick(rng, pool.last);
	}
	taken?.add(`${firstName} ${lastName}`);
	return { firstName, lastName };
}

// ---------- club bases ----------

/**
 * Base strength per club as the z-score of its league ppg (table order = place; ppg descending), scaled by
 * (league ppg sd / model.refPpgSd) ^ model.ppgSdExponent, so a tighter league gets a smaller spread of strength.
 * Without any ppg the bases fall back to a linear ramp by input order (+1.5 ... -1.5).
 */
export function clubBases(
	table: { clubKey: string; ppg: number | null }[],
	model: SquadModel = SQUAD_MODEL,
): Map<string, number> {
	const out = new Map<string, number>();
	const n = table.length;
	const known = table.filter((t) => t.ppg !== null).map((t) => t.ppg as number);
	if (known.length < 2) {
		table.forEach((t, i) => {
			out.set(t.clubKey, n < 2 ? 0 : 1.5 - (3 * i) / (n - 1));
		});
		return out;
	}
	const mean = known.reduce((s, x) => s + x, 0) / known.length;
	const sd = Math.sqrt(
		known.reduce((s, x) => s + (x - mean) ** 2, 0) / known.length,
	);
	const scale = (sd / model.refPpgSd) ** model.ppgSdExponent;
	table.forEach((t, i) => {
		const z = sd > 0 && t.ppg !== null ? ((t.ppg - mean) / sd) * scale : 0;
		// tiny tie-break keeps the table order for equal ppg
		out.set(t.clubKey, z - i * 1e-6);
	});
	return out;
}

// ---------- squad ----------

type Role = "starter" | "rotation" | "reserve";

type Draft = {
	position: Position;
	z: number;
	skill: {
		attack: number;
		creativity: number;
		defense: number;
		goalkeeping: number;
		discipline: number;
	};
};

function minutesShare(
	rng: Rng,
	model: SquadModel,
	position: Position,
	role: Role,
	rank: number,
	z: number,
	zSpan: [number, number],
): number {
	const m = model.minutes;
	const u =
		zSpan[1] > zSpan[0]
			? clamp((z - zSpan[0]) / (zSpan[1] - zSpan[0]), 0, 1)
			: 0.5;
	let range: [number, number];
	if (position === "Goalkeeper") {
		range =
			role === "starter"
				? m.keeperFirst
				: role === "rotation"
					? m.keeperBackup
					: m.keeperThird;
	} else {
		range =
			role === "starter"
				? m.starter
				: role === "rotation"
					? m.rotation
					: m.reserve;
	}
	const noise = (rng() - 0.5) * 0.1;
	// rank breaks ties between equal-quality players of one role
	return clamp(range[0] + range[1] * u + noise - rank * 0.003, 0, 1);
}

function buildCounters(
	rng: Rng,
	model: SquadModel,
	position: Position,
	minutes: number,
	draft: Draft,
): Counters {
	const r = model.rates[position];
	const s = model.spread;
	const k = draft.skill;
	const f = minutes / 90;
	const rate = (base: number, skill: number, spread: number) =>
		base * Math.exp(skill * spread);
	const lam = (base: number, skill: number, spread: number) =>
		rate(base, skill, spread) * f;

	const cnt = (lambda: number) => noisyCount(rng, lambda, model.countNoise);
	const bin = (n: number, p: number) =>
		noisyBinomial(rng, n, p, model.countNoise);

	const shotsTotal = cnt(lam(r.shotsTotal, k.attack, s.attack));
	const shotsOn = Math.min(
		shotsTotal,
		bin(
			shotsTotal,
			clamp(r.shotsOnShare + k.attack * model.shotAccuracySpread, 0.05, 0.9),
		),
	);
	const goals = cnt(lam(r.goals, k.attack, s.attack));
	const penaltyScored = Math.min(goals, bin(goals, r.penaltyShare));
	const duels = cnt(r.duels * f);
	const duelsWon = bin(
		duels,
		clamp(r.duelWinRate + k.defense * model.duelWinSpread, 0.05, 0.95),
	);

	return {
		goals,
		penaltyScored,
		shotsTotal,
		shotsOn,
		assists: cnt(lam(r.assists, k.creativity, s.creativity)),
		passesKey: cnt(lam(r.passesKey, k.creativity, s.creativity)),
		passesTotal: cnt(lam(r.passesTotal, k.creativity, s.creativity / 2)),
		dribblesSuccess: cnt(lam(r.dribblesSuccess, k.creativity, s.creativity)),
		tackles: cnt(lam(r.tackles, k.defense, s.defense)),
		interceptions: cnt(lam(r.interceptions, k.defense, s.defense)),
		blocks: cnt(lam(r.blocks, k.defense, s.defense)),
		duels,
		duelsWon,
		dribblesPast: cnt(lam(r.dribblesPast, k.defense, -s.defense)),
		saves: cnt(lam(r.saves, k.goalkeeping, s.goalkeeping)),
		goalsConceded: cnt(lam(r.goalsConceded, k.goalkeeping, -s.goalkeeping)),
		penaltySaved: cnt(lam(r.penaltySaved, k.goalkeeping, s.goalkeeping)),
		foulsCommitted: cnt(lam(r.foulsCommitted, k.discipline, -s.discipline)),
		yellowCards: cnt(lam(r.yellowCards, k.discipline, -s.discipline)),
		yellowRedCards: cnt(lam(r.yellowRedCards, k.discipline, -s.discipline)),
		redCards: cnt(lam(r.redCards, k.discipline, -s.discipline)),
	};
}

/**
 * 25 players (3 GK, 8 DEF, 8 MID, 6 ATT) with season stats. Hidden quality = club base + individual noise;
 * within a position the best become starters, then rotation and reserves, which sets the minutes.
 * clubMatches = club matches with a result (minutes <= clubMatches x 90).
 */
export function generateSquad(
	input: {
		clubKey: string;
		country: string;
		base: number;
		clubMatches: number;
		season: number;
	},
	model: SquadModel = SQUAD_MODEL,
): GeneratedPlayer[] {
	const { clubKey, country, base, clubMatches, season } = input;
	const rng = createRng(hashSeed(`squad|${clubKey}|${season}`));
	const clubMinutes = Math.max(0, clubMatches) * 90;
	const taken = new Set<string>();

	const drafts: Draft[] = [];
	for (const position of POSITIONS) {
		const slots = model.slots[position];
		const n = slots.starters + slots.rotation + slots.reserves;
		for (let i = 0; i < n; i++) {
			const [top, bottom] = model.rankRamp[position];
			const z =
				base * model.teamEffect +
				(n > 1 ? top + ((bottom - top) * i) / (n - 1) : 0) +
				normal(rng) * model.individualSd;
			const trait = () => model.traitFollow * z + normal(rng) * model.traitSd;
			const profile =
				position === "Midfielder"
					? (i % 2 === 0 ? 1 : -1) * model.midProfile
					: 0;
			drafts.push({
				position,
				z,
				skill: {
					attack: trait() - profile,
					creativity: trait() - profile,
					defense: trait() + profile,
					goalkeeping: trait(),
					discipline: 0.3 * z + normal(rng) * 1.0,
				},
			});
		}
	}

	// role by rank of z within the position
	const roles = new Map<Draft, { role: Role; rank: number }>();
	const zRange = new Map<Position, [number, number]>();
	for (const position of POSITIONS) {
		const slots = model.slots[position];
		const group = drafts
			.filter((d) => d.position === position)
			.sort((a, b) => b.z - a.z);
		group.forEach((d, i) => {
			const role: Role =
				i < slots.starters
					? "starter"
					: i < slots.starters + slots.rotation
						? "rotation"
						: "reserve";
			roles.set(d, { role, rank: i });
		});
		zRange.set(position, [group[group.length - 1]?.z ?? 0, group[0]?.z ?? 0]);
	}

	return drafts.map((d, idx) => {
		const nationality = pickNationality(rng, country);
		const { firstName, lastName } = pickName(rng, nationality, taken);
		const info = roles.get(d) ?? { role: "reserve" as Role, rank: 0 };
		const share = minutesShare(
			rng,
			model,
			d.position,
			info.role,
			info.rank,
			d.z,
			zRange.get(d.position) ?? [0, 0],
		);
		const minutes = Math.min(clubMinutes, Math.round(clubMinutes * share));
		const counters = buildCounters(rng, model, d.position, minutes, d);
		const rate = model.rates[d.position].rating;
		const rating =
			minutes > 0
				? Math.round(
						clamp(
							rate +
								d.z * model.rating.perSkill +
								normal(rng) * model.rating.noiseSd,
							model.rating.min,
							model.rating.max,
						) * 1000,
					) / 1000
				: null;
		const sourceKey = `gen:${clubKey}:${season}:${idx + 1}`;
		return {
			sourceKey,
			firstName,
			lastName,
			name: `${firstName.charAt(0)}. ${lastName}`,
			birthDate: birthDate(rng, season, 17, 35),
			nationality,
			position: d.position,
			heightCm: drawHeight(d.position, sourceKey),
			stats: { minutes, rating, counters },
		};
	});
}

// ---------- academy players ----------

/** Nationality and name of a player created during a career; deterministic from his source key. */
export function generatePerson(
	sourceKey: string,
	country: string,
): Pick<GeneratedPlayer, "firstName" | "lastName" | "name" | "nationality"> {
	const rng = createRng(hashSeed(`person|${sourceKey}`));
	const nationality = pickNationality(rng, country);
	const { firstName, lastName } = pickName(rng, nationality);
	return {
		firstName,
		lastName,
		name: `${firstName.charAt(0)}. ${lastName}`,
		nationality,
	};
}

// ---------- coach ----------

export function generateCoach(input: {
	clubKey: string;
	country: string;
	season: number;
}): GeneratedCoach {
	const { clubKey, country, season } = input;
	const rng = createRng(hashSeed(`coach|${clubKey}|${season}`));
	const nationality = pickNationality(rng, country);
	const { firstName, lastName } = pickName(rng, nationality);

	const weights = SQUAD_MODEL.formationWeights;
	const ids = (Object.keys(FORMATIONS) as FormationId[]).filter(
		(id) => (weights[id] ?? 0) > 0,
	);
	const total = ids.reduce((s, id) => s + (weights[id] ?? 0), 0);
	let roll = rng() * total;
	let formation: FormationId = ids[0] ?? "4-4-2";
	for (const id of ids) {
		roll -= weights[id] ?? 0;
		if (roll < 0) {
			formation = id;
			break;
		}
	}

	return {
		firstName,
		lastName,
		name: `${firstName} ${lastName}`,
		nationality,
		birthDate: birthDate(rng, season, 38, 65),
		formation,
	};
}
