// Synthetic squads and coaches for leagues without real squad data (openfootball only has clubs and fixtures).
// Pure module: no DB, no framework; deterministic from (clubKey, season). Baselines fitted to the real
// Premier League 2024/25 player stats (players >= 900 minutes), see SQUAD_MODEL.

import type { Counters, Position } from "~/engine/attributes";
import { createRng, type Rng } from "~/engine/rng";
import { FORMATIONS, type FormationId } from "~/engine/tactics";
import { COUNTRIES, type Country, NAME_POOLS } from "./names";

export type GeneratedPlayer = {
	sourceKey: string;
	firstName: string;
	lastName: string;
	/** "<Initial>. <LastName>" */
	name: string;
	/** ISO date, YYYY-MM-DD. */
	birthDate: string;
	nationality: Country;
	position: Position;
	stats: { minutes: number; rating: number | null; counters: Counters };
};

export type GeneratedCoach = {
	firstName: string;
	lastName: string;
	name: string;
	nationality: Country;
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
	/** Club base (z-score of league ppg) -> player quality. */
	teamEffect: number;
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
 * Phase 4 tunes these against the calibration.
 */
export const SQUAD_MODEL: SquadModel = {
	slots: {
		Goalkeeper: { starters: 1, rotation: 1, reserves: 1 },
		Defender: { starters: 4, rotation: 2, reserves: 2 },
		Midfielder: { starters: 4, rotation: 2, reserves: 2 },
		Attacker: { starters: 2, rotation: 2, reserves: 2 },
	},
	teamEffect: 0.6,
	individualSd: 0.8,
	traitFollow: 0.7,
	traitSd: 0.7,
	spread: {
		attack: 0.3,
		creativity: 0.22,
		defense: 0.2,
		goalkeeping: 0.2,
		discipline: 0.25,
	},
	duelWinSpread: 0.035,
	shotAccuracySpread: 0.04,
	minutes: {
		starter: [0.55, 0.35],
		rotation: [0.2, 0.3],
		reserve: [0.02, 0.2],
		keeperFirst: [0.88, 0.12],
		keeperBackup: [0.02, 0.1],
		keeperThird: [0, 0.01],
	},
	rating: { perSkill: 0.18, noiseSd: 0.08, min: 6.0, max: 8.0 },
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
		"4-4-2": 0.2,
		"4-3-3": 0.22,
		"4-2-3-1": 0.24,
		"4-5-1": 0.08,
		"3-5-2": 0.08,
		"3-4-3": 0.07,
		"5-3-2": 0.07,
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

function pickNationality(rng: Rng, country: Country): Country {
	if (rng() < HOME_NATIONALITY_SHARE) return country;
	const others = COUNTRIES.filter((c) => c !== country);
	return pick(rng, others);
}

function pickName(
	rng: Rng,
	nationality: Country,
	taken?: Set<string>,
): { firstName: string; lastName: string } {
	const pool = NAME_POOLS[nationality];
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
 * Base strength per club as the z-score of its league ppg (table order = place; ppg descending).
 * Without any ppg the bases fall back to a linear ramp by input order (+1.5 ... -1.5).
 */
export function clubBases(
	table: { clubKey: string; ppg: number | null }[],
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
	table.forEach((t, i) => {
		const z = sd > 0 && t.ppg !== null ? (t.ppg - mean) / sd : 0;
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

	const shotsTotal = count(rng, lam(r.shotsTotal, k.attack, s.attack));
	const shotsOn = Math.min(
		shotsTotal,
		binomial(
			rng,
			shotsTotal,
			clamp(r.shotsOnShare + k.attack * model.shotAccuracySpread, 0.05, 0.9),
		),
	);
	const goals = count(rng, lam(r.goals, k.attack, s.attack));
	const penaltyScored = Math.min(goals, binomial(rng, goals, r.penaltyShare));
	const duels = count(rng, r.duels * f);
	const duelsWon = binomial(
		rng,
		duels,
		clamp(r.duelWinRate + k.defense * model.duelWinSpread, 0.05, 0.95),
	);

	return {
		goals,
		penaltyScored,
		shotsTotal,
		shotsOn,
		assists: count(rng, lam(r.assists, k.creativity, s.creativity)),
		passesKey: count(rng, lam(r.passesKey, k.creativity, s.creativity)),
		passesTotal: count(rng, lam(r.passesTotal, k.creativity, s.creativity / 2)),
		dribblesSuccess: count(
			rng,
			lam(r.dribblesSuccess, k.creativity, s.creativity),
		),
		tackles: count(rng, lam(r.tackles, k.defense, s.defense)),
		interceptions: count(rng, lam(r.interceptions, k.defense, s.defense)),
		blocks: count(rng, lam(r.blocks, k.defense, s.defense)),
		duels,
		duelsWon,
		dribblesPast: count(rng, lam(r.dribblesPast, k.defense, -s.defense)),
		saves: count(rng, lam(r.saves, k.goalkeeping, s.goalkeeping)),
		goalsConceded: count(
			rng,
			lam(r.goalsConceded, k.goalkeeping, -s.goalkeeping),
		),
		penaltySaved: count(rng, lam(r.penaltySaved, k.goalkeeping, s.goalkeeping)),
		foulsCommitted: count(
			rng,
			lam(r.foulsCommitted, k.discipline, -s.discipline),
		),
		yellowCards: count(rng, lam(r.yellowCards, k.discipline, -s.discipline)),
		yellowRedCards: count(
			rng,
			lam(r.yellowRedCards, k.discipline, -s.discipline),
		),
		redCards: count(rng, lam(r.redCards, k.discipline, -s.discipline)),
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
		country: Country;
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
			const z = base * model.teamEffect + normal(rng) * model.individualSd;
			const trait = () => model.traitFollow * z + normal(rng) * model.traitSd;
			drafts.push({
				position,
				z,
				skill: {
					attack: trait(),
					creativity: trait(),
					defense: trait(),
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
		return {
			sourceKey: `gen:${clubKey}:${season}:${idx + 1}`,
			firstName,
			lastName,
			name: `${firstName.charAt(0)}. ${lastName}`,
			birthDate: birthDate(rng, season, 17, 35),
			nationality,
			position: d.position,
			stats: { minutes, rating, counters },
		};
	});
}

// ---------- coach ----------

export function generateCoach(input: {
	clubKey: string;
	country: Country;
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
