// One minute of a match action by action: possessions made of passes, dribbles, duels, tackles,
// interceptions, blocks and fouls that end with a shot or a loss, and in-match penalties. The score
// and the player statistics come only from here.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { AttributeId, PlayerAttributes } from "./attributes";
import { penaltyProbability } from "./penalties";
import type { Rng } from "./rng";
import type { Role } from "./tactics";

/** Index of every counter of PlayerMatchStats in StatCounters. */
const STAT = {
	goals: 0,
	assists: 1,
	shots: 2,
	shotsOn: 3,
	keyPasses: 4,
	passes: 5,
	passesOk: 6,
	tackles: 7,
	interceptions: 8,
	blocks: 9,
	duels: 10,
	duelsWon: 11,
	dribbles: 12,
	dribblesOk: 13,
	fouls: 14,
	fouled: 15,
	saves: 16,
	/** Goals let in by the goalkeeper on the pitch; 0 for outfield players. */
	conceded: 17,
	/** Mistakes that led to a goal. */
	errors: 18,
	penaltiesMissed: 19,
	yellow: 20,
	/** Any dismissal (straight red or second yellow). */
	red: 21,
} as const;

export type MatchStatKey = keyof typeof STAT;

/** Match statistics of one player, or their sum for a side. */
export type PlayerMatchStats = Record<MatchStatKey, number>;

export const MATCH_STAT_KEYS = Object.keys(STAT) as MatchStatKey[];

/** Running counters of one player, indexed by STAT. */
export type StatCounters = Float64Array;

export const newCounters = (): StatCounters =>
	new Float64Array(MATCH_STAT_KEYS.length);

export function statsOf(c: StatCounters): PlayerMatchStats {
	const out = {} as PlayerMatchStats;
	for (const key of MATCH_STAT_KEYS) out[key] = c[STAT[key]] ?? 0;
	return out;
}

export function addCounters(into: StatCounters, from: StatCounters): void {
	for (let i = 0; i < into.length; i++)
		into[i] = (into[i] ?? 0) + (from[i] ?? 0);
}

type RoleWeights = Record<Role, number>;

/** Who does what: an action's player is drawn by role weight x (attribute + attributeFloor). */
type PickKind =
	| "pass"
	| "dribble"
	| "tackle"
	| "intercept"
	| "block"
	| "foul"
	| "aerial"
	| "shot"
	| "keyPass"
	| "error";

export type MatchEventModel = {
	/** Probability that an open-play shot is a goal (average shooter). */
	conversion: number;
	/** Multiplier of λ that keeps the mean goals of the match despite leading/trailing. */
	goalScale: number;
	/** Multipliers of a side's λ when it leads / trails (1 when level): the draws of the match. */
	leading: number;
	trailing: number;
	/** In-match penalties per side per 90 minutes; their goals are part of λ. */
	penaltiesPer90: number;
	/** Share of missed penalties saved by the goalkeeper (the others are off target). */
	penaltySavedShare: number;
	/** Share of open-play shots taken with the head (heading instead of finishing). */
	headerShare: number;
	/** Split of open-play shots that are not goals: saved, blocked, the rest off target. */
	savedShare: number;
	blockedShare: number;
	/** Share of open-play shots with a key pass (an assist when scored). */
	keyPassShare: number;
	/** Share of open-play goals given away by a mistake (no key pass). */
	errorShare: number;
	/** Chance of one more pass before a shot. */
	buildUp: number;
	/** Shares of the actions of a possession without a shot; the rest are passes. */
	dribbleShare: number;
	challengeShare: number;
	foulShare: number;
	aerialShare: number;
	/** Average outcomes. */
	passFail: number;
	/** Chance that a failed pass loses the ball (equal sides). */
	lossAfterFail: number;
	/** Exponent of λ own / λ opponent: the stronger side keeps the ball longer. */
	controlExponent: number;
	interceptShare: number;
	blockedPassShare: number;
	/** Chance that a successful pass of a possession without a shot is a key pass all the same. */
	looseKeyPass: number;
	dribbleSuccess: number;
	challengeWon: number;
	aerialWon: number;
	/** Change of an outcome per 100 points of attribute above the own eleven's mean. */
	passWeight: number;
	duelWeight: number;
	/** Relative change of conversion and of the saved share per 100 points, likewise. */
	finishWeight: number;
	shootWeight: number;
	attributeFloor: number;
	roles: Record<PickKind, RoleWeights>;
};

const byRole = (
	GK: number,
	DEF: number,
	DM: number,
	CM: number,
	AM: number,
	ST: number,
): RoleWeights => ({ GK, DEF, DM, CM, AM, ST });

/**
 * Tuned 2026-12-02 on the per-match statistics of PL 2024 (shots 19.6, passes 926, tackles 37, ...) and,
 * for goalScale / leading / trailing, on the Dixon-Coles grid: a synthetic 20-club league, 40000
 * matches, goals 2.63 (grid 2.63), home wins 43.9% (43.8), draws 24.0% (24.3). Blocked
 * shots count as shots.
 */
export const MATCH_EVENT_MODEL: MatchEventModel = {
	conversion: 0.127,
	goalScale: 1.018,
	leading: 0.88,
	trailing: 1.12,
	penaltiesPer90: 0.125,
	penaltySavedShare: 0.7,
	headerShare: 0.17,
	savedShare: 0.4,
	blockedShare: 0.266,
	keyPassShare: 0.92,
	errorShare: 0.07,
	buildUp: 0.72,
	dribbleShare: 0.0366,
	challengeShare: 0.0307,
	foulShare: 0.0198,
	aerialShare: 0.0169,
	passFail: 0.17,
	lossAfterFail: 0.8,
	controlExponent: 0.25,
	interceptShare: 0.14,
	blockedPassShare: 0.027,
	looseKeyPass: 0.0052,
	dribbleSuccess: 0.49,
	challengeWon: 0.65,
	aerialWon: 0.5,
	passWeight: 0.2,
	duelWeight: 0.4,
	finishWeight: 0.8,
	shootWeight: 0.4,
	attributeFloor: 20,
	roles: {
		pass: byRole(0.75, 1.25, 1.3, 1.1, 0.9, 0.55),
		dribble: byRole(0, 0.35, 0.5, 0.9, 1.6, 1.5),
		tackle: byRole(0.02, 1.3, 1.5, 1.2, 0.9, 0.5),
		intercept: byRole(0.05, 1.5, 1.4, 0.9, 0.5, 0.3),
		block: byRole(0, 2, 1, 0.7, 0.4, 0.25),
		foul: byRole(0.05, 1, 1.3, 1.1, 1, 1.1),
		aerial: byRole(0.05, 1.4, 1, 0.7, 0.6, 1.5),
		shot: byRole(0, 0.4, 0.6, 0.9, 1.5, 2.2),
		keyPass: byRole(0.05, 0.6, 0.8, 1.1, 1.7, 1),
		error: byRole(1.5, 1.2, 0.8, 0.5, 0.2, 0.1),
	},
};

const ELEVEN = 11;

// Rows of EventSide.weights.
const PASS = 0;
const DRIBBLE = 1;
const TACKLE = 2;
const INTERCEPT = 3;
const BLOCK = 4;
const FOUL = 5;
const AERIAL = 6;
const SHOT = 7;
const KEY = 8;
const ERROR = 9;

/** Order of the rows above, and the value behind each pick. */
const PICKS: [PickKind, (p: PlayerAttributes, role: Role) => number][] = [
	["pass", (p) => p.values.passing],
	["dribble", (p) => p.values.dribbling],
	["tackle", (p) => p.values.tackling],
	[
		"intercept",
		(p, role) => (role === "GK" ? p.values.sweeping : p.values.interceptions),
	],
	["block", (p) => p.values.marking],
	["foul", (p) => 100 - p.values.discipline],
	["aerial", (p) => p.values.heading],
	["shot", (p) => p.values.shooting],
	["keyPass", (p) => p.values.keyPassing],
	["error", (p) => 100 - p.values.passing],
];

// Rows of EventSide.skill.
const S_PASS = 0;
const S_DRIBBLE = 1;
const S_TACKLE = 2;
const S_DUEL = 3;
const S_HEAD = 4;
const S_FINISH = 5;
const S_HEADER = 6;
const S_SHOOT = 7;

/** Order of the rows above: attribute and the pick whose weights make the eleven's mean. */
const SKILLS: [AttributeId, number][] = [
	["passing", PASS],
	["dribbling", DRIBBLE],
	["tackling", TACKLE],
	["duels", PASS],
	["heading", AERIAL],
	["finishing", SHOT],
	["heading", SHOT],
	["shooting", SHOT],
];

const SKILL_PICK = SKILLS.map(([, kind]) => kind);

/** A player on the pitch. */
export type EventSlot = {
	role: Role;
	player: PlayerAttributes;
	stats: StatCounters;
};

/**
 * The players of one side prepared for the minutes to come: pick weights (change with the lineup)
 * and skills relative to the own eleven's mean (change with the condition).
 */
export type EventSide = {
	slots: EventSlot[];
	/** Share of the player's full ability per slot: fatigue, out of position; a substitute's boost can take it above 1. */
	condition: Float64Array;
	weights: Float64Array;
	totals: Float64Array;
	/** Attribute behind each skill row at full condition. */
	ability: Float64Array;
	skill: Float64Array;
	/** Slot index of the goalkeeper and of the best penalty taker; -1 = none. */
	keeper: number;
	taker: number;
};

/** Prepared side for a lineup; `setCondition` before its first minute. */
export function eventSide(
	slots: EventSlot[],
	model: MatchEventModel = MATCH_EVENT_MODEL,
): EventSide {
	const weights = new Float64Array(PICKS.length * ELEVEN);
	const totals = new Float64Array(PICKS.length);
	for (const [k, [kind, value]] of PICKS.entries()) {
		const roles = model.roles[kind];
		let total = 0;
		for (const [i, { role, player }] of slots.entries()) {
			const w = roles[role] * (value(player, role) + model.attributeFloor);
			weights[k * ELEVEN + i] = w;
			total += w;
		}
		totals[k] = total;
	}
	const ability = new Float64Array(SKILLS.length * ELEVEN);
	for (const [s, [id]] of SKILLS.entries()) {
		for (const [i, { player }] of slots.entries()) {
			ability[s * ELEVEN + i] = player.values[id];
		}
	}
	let taker = -1;
	let best: PlayerAttributes | undefined;
	for (const [i, { player }] of slots.entries()) {
		if (
			!best ||
			player.values.penalties > best.values.penalties ||
			(player.values.penalties === best.values.penalties &&
				player.playerId < best.playerId)
		) {
			taker = i;
			best = player;
		}
	}
	return {
		slots,
		condition: new Float64Array(ELEVEN).fill(1),
		weights,
		totals,
		ability,
		skill: new Float64Array(SKILLS.length * ELEVEN),
		keeper: slots.findIndex((s) => s.role === "GK"),
		taker,
	};
}

/** Recomputes the skills after `side.condition` changed. */
export function refreshSkills(side: EventSide): void {
	const { condition, weights, totals, ability, skill } = side;
	const n = side.slots.length;
	for (let s = 0; s < SKILL_PICK.length; s++) {
		const kind = SKILL_PICK[s] as number;
		let sum = 0;
		for (let i = 0; i < n; i++) {
			const v = (ability[s * ELEVEN + i] as number) * (condition[i] as number);
			skill[s * ELEVEN + i] = v;
			sum += v * (weights[kind * ELEVEN + i] as number);
		}
		const total = totals[kind] as number;
		const mean = total > 0 ? sum / total : 0;
		for (let i = 0; i < n; i++) {
			skill[s * ELEVEN + i] = (skill[s * ELEVEN + i] as number) - mean;
		}
	}
}

export type ShotOutcome = "saved" | "off" | "blocked";

/** What the commentary shows of a minute, in order. */
export type MinuteEvent = {
	side: "home" | "away";
	kind: "goal" | "shot" | "error";
	/** Scorer, shooter, or the player of `side` whose mistake led to the goal that follows. */
	playerId: number;
	/** goal: the assisting player, null without an assist. */
	assistPlayerId?: number | null;
	/** goal, shot: from an in-match penalty. */
	penalty?: boolean;
	/** shot */
	outcome?: ShotOutcome;
};

/** A side in one minute: expected goals per 90 of its attack and its goals so far. */
export type MinuteSide = { side: EventSide; lambda: number; goals: number };

const MINUTES = 90;
/** Safety limit of a possession; never reached in practice. */
const MAX_ACTIONS = 100;
/** Largest chance of a goal from one shot. */
const MAX_CONVERSION = 0.95;

function pick(side: EventSide, kind: number, u: number): number {
	const n = side.slots.length;
	let x = u * (side.totals[kind] as number);
	for (let i = 0; i < n; i++) {
		x -= side.weights[kind * ELEVEN + i] as number;
		if (x < 0) return i;
	}
	return n - 1;
}

const statsAt = (side: EventSide, i: number): StatCounters =>
	(side.slots[i] as EventSlot).stats;

const skillAt = (side: EventSide, skill: number, i: number): number =>
	side.skill[skill * ELEVEN + i] as number;

function inc(c: StatCounters, stat: number): void {
	c[stat] = (c[stat] as number) + 1;
}

function duel(winner: StatCounters, loser: StatCounters): void {
	inc(winner, STAT.duels);
	inc(winner, STAT.duelsWon);
	inc(loser, STAT.duels);
}

function foul(offender: StatCounters, victim: StatCounters): void {
	inc(offender, STAT.fouls);
	inc(victim, STAT.fouled);
	duel(victim, offender);
}

/** A card: the foul behind it, on a player of `opponents`, and the card counter. */
export function bookedFoul(
	rng: Rng,
	offender: StatCounters,
	opponents: EventSide,
	card: "yellow" | "red",
): void {
	inc(offender, STAT[card]);
	if (opponents.slots.length === 0) {
		inc(offender, STAT.fouls);
		return;
	}
	foul(offender, statsAt(opponents, pick(opponents, DRIBBLE, rng())));
}

/** A possession that does not reach a shot: actions until the ball is lost. */
function lostPossession(
	rng: Rng,
	a: EventSide,
	d: EventSide,
	loss: number,
	m: MatchEventModel,
): void {
	const n = a.slots.length;
	const dribble = m.dribbleShare;
	const challenge = dribble + m.challengeShare;
	const fouled = challenge + m.foulShare;
	const aerial = fouled + m.aerialShare;
	let h = pick(a, PASS, rng());
	for (let step = 0; step < MAX_ACTIONS; step++) {
		const u = rng();
		if (u >= aerial) {
			const holder = statsAt(a, h);
			inc(holder, STAT.passes);
			const v = rng();
			const fail = m.passFail - (m.passWeight * skillAt(a, S_PASS, h)) / 100;
			if (v >= fail) {
				inc(holder, STAT.passesOk);
				// Relative to an average player of the eleven: creators find the last pass more often.
				const key =
					(m.looseKeyPass * n * (a.weights[KEY * ELEVEN + h] as number)) /
					(a.totals[KEY] as number);
				if (v > 1 - key) inc(holder, STAT.keyPasses);
				const to = pick(a, PASS, rng());
				h = to === h ? (h + 1) % n : to;
				continue;
			}
			if (rng() >= loss) continue;
			const w = rng();
			if (w < m.interceptShare) {
				inc(statsAt(d, pick(d, INTERCEPT, rng())), STAT.interceptions);
			} else if (w < m.interceptShare + m.blockedPassShare) {
				inc(statsAt(d, pick(d, BLOCK, rng())), STAT.blocks);
			}
			return;
		}
		if (u < dribble) {
			h = pick(a, DRIBBLE, rng());
			const t = pick(d, TACKLE, rng());
			const own = statsAt(a, h);
			const other = statsAt(d, t);
			inc(own, STAT.dribbles);
			const p =
				m.dribbleSuccess +
				(m.duelWeight * (skillAt(a, S_DRIBBLE, h) - skillAt(d, S_TACKLE, t))) /
					100;
			if (rng() < p) {
				inc(own, STAT.dribblesOk);
				duel(own, other);
				continue;
			}
			inc(other, STAT.tackles);
			duel(other, own);
			return;
		}
		if (u < challenge) {
			const t = pick(d, TACKLE, rng());
			const own = statsAt(a, h);
			const other = statsAt(d, t);
			const p =
				m.challengeWon +
				(m.duelWeight * (skillAt(d, S_TACKLE, t) - skillAt(a, S_DUEL, h))) /
					100;
			if (rng() >= p) {
				duel(own, other);
				continue;
			}
			inc(other, STAT.tackles);
			duel(other, own);
			return;
		}
		if (u < fouled) {
			// The free kick keeps the ball.
			foul(statsAt(d, pick(d, FOUL, rng())), statsAt(a, h));
			continue;
		}
		h = pick(a, AERIAL, rng());
		const t = pick(d, AERIAL, rng());
		const p =
			m.aerialWon +
			(m.duelWeight * (skillAt(a, S_HEAD, h) - skillAt(d, S_HEAD, t))) / 100;
		if (rng() < p) {
			duel(statsAt(a, h), statsAt(d, t));
			continue;
		}
		duel(statsAt(d, t), statsAt(a, h));
		return;
	}
}

/** Passes that lead to the shot; none is lost. */
function buildUp(rng: Rng, a: EventSide, m: MatchEventModel): void {
	const n = a.slots.length;
	let h = pick(a, PASS, rng());
	while (rng() < m.buildUp) {
		const c = statsAt(a, h);
		inc(c, STAT.passes);
		inc(c, STAT.passesOk);
		const to = pick(a, PASS, rng());
		h = to === h ? (h + 1) % n : to;
	}
}

const idAt = (side: EventSide, i: number): number =>
	(side.slots[i] as EventSlot).player.playerId;

/** Draws that decide the goals of one side in a minute, always taken in the same order. */
const DRAWS = 6;
const D_PENALTY = 0;
const D_PENALTY_GOAL = 1;
const D_SHOT = 2;
const D_SHOOTER = 3;
const D_HEADER = 4;
const D_GOAL = 5;

function scored(a: EventSide, d: EventSide, shooter: number): void {
	const c = statsAt(a, shooter);
	inc(c, STAT.shotsOn);
	inc(c, STAT.goals);
	if (d.keeper >= 0) inc(statsAt(d, d.keeper), STAT.conceded);
}

/** Shot that is not a goal; a save needs a keeper, a block an outfield defender. */
function failedShot(
	rng: Rng,
	d: EventSide,
	shooter: StatCounters,
	wanted: ShotOutcome,
): ShotOutcome {
	if (wanted === "saved" && d.keeper >= 0) {
		inc(shooter, STAT.shotsOn);
		inc(statsAt(d, d.keeper), STAT.saves);
		return "saved";
	}
	if (wanted === "blocked" && (d.totals[BLOCK] as number) > 0) {
		inc(statsAt(d, pick(d, BLOCK, rng())), STAT.blocks);
		return "blocked";
	}
	return "off";
}

/** Chance of a penalty goal of `a` with its taker against the keeper of `d`. */
function penaltyChance(a: EventSide, d: EventSide): number {
	const taker = (a.slots[a.taker] as EventSlot).player;
	const keeper = d.slots[d.keeper]?.player;
	return penaltyProbability(
		{ playerId: taker.playerId, penalties: taker.values.penalties },
		keeper ? { penaltySaving: keeper.values.penaltySaving } : null,
	);
}

/** The part of a minute in which `att` attacks. */
function attack(
	rng: Rng,
	att: MinuteSide,
	def: MinuteSide,
	name: "home" | "away",
	draws: Float64Array,
	at: number,
	m: MatchEventModel,
	events: MinuteEvent[],
): void {
	const a = att.side;
	const d = def.side;
	if (a.slots.length < 2) return;
	const diff = att.goals - def.goals;
	const state = diff > 0 ? m.leading : diff < 0 ? m.trailing : 1;
	const goals = (att.lambda * state * m.goalScale) / MINUTES;

	// Open-play goals are what the penalties leave of λ, whatever the taker.
	const penaltyGoal = penaltyChance(a, d);
	const penalty = Math.min(m.penaltiesPer90 / MINUTES, goals / 2);
	const open = Math.min(MAX_CONVERSION, goals - penalty * penaltyGoal);
	const conversion = Math.max(m.conversion, open);

	if ((draws[at + D_SHOT] as number) < open / conversion) {
		const s = pick(a, SHOT, draws[at + D_SHOOTER] as number);
		const shooter = statsAt(a, s);
		const header = (draws[at + D_HEADER] as number) < m.headerShare;
		const skill = skillAt(a, header ? S_HEADER : S_FINISH, s);
		const goal =
			(draws[at + D_GOAL] as number) <
			conversion * (1 + (m.finishWeight * skill) / 100);
		inc(shooter, STAT.shots);
		const error =
			goal && (d.totals[ERROR] as number) > 0 && rng() < m.errorShare;
		let assist = -1;
		if (error) {
			const e = pick(d, ERROR, rng());
			inc(statsAt(d, e), STAT.errors);
			events.push({
				side: name === "home" ? "away" : "home",
				kind: "error",
				playerId: idAt(d, e),
			});
		} else {
			buildUp(rng, a, m);
			if (rng() < m.keyPassShare) {
				const k = pick(a, KEY, rng());
				assist = k === s ? (k + 1) % a.slots.length : k;
				const c = statsAt(a, assist);
				inc(c, STAT.passes);
				inc(c, STAT.passesOk);
				inc(c, STAT.keyPasses);
				if (goal) inc(c, STAT.assists);
			}
		}
		if (goal) {
			scored(a, d, s);
			events.push({
				side: name,
				kind: "goal",
				playerId: idAt(a, s),
				assistPlayerId: assist < 0 ? null : idAt(a, assist),
			});
		} else {
			const saved =
				m.savedShare * (1 + (m.shootWeight * skillAt(a, S_SHOOT, s)) / 100);
			const u = rng();
			const outcome = failedShot(
				rng,
				d,
				shooter,
				u < saved ? "saved" : u < saved + m.blockedShare ? "blocked" : "off",
			);
			events.push({ side: name, kind: "shot", playerId: idAt(a, s), outcome });
		}
	} else if (d.slots.length >= 2) {
		const control = (att.lambda / def.lambda) ** m.controlExponent;
		lostPossession(rng, a, d, m.lossAfterFail / control, m);
	}

	if (d.slots.length > 0 && (draws[at + D_PENALTY] as number) < penalty) {
		foul(
			statsAt(d, pick(d, TACKLE, rng())),
			statsAt(a, pick(a, DRIBBLE, rng())),
		);
		const t = a.taker;
		const taker = statsAt(a, t);
		inc(taker, STAT.shots);
		if ((draws[at + D_PENALTY_GOAL] as number) < penaltyGoal) {
			scored(a, d, t);
			events.push({
				side: name,
				kind: "goal",
				playerId: idAt(a, t),
				assistPlayerId: null,
				penalty: true,
			});
		} else {
			inc(taker, STAT.penaltiesMissed);
			const outcome = failedShot(
				rng,
				d,
				taker,
				rng() < m.penaltySavedShare ? "saved" : "off",
			);
			events.push({
				side: name,
				kind: "shot",
				playerId: idAt(a, t),
				outcome,
				penalty: true,
			});
		}
	}
}

const draws = new Float64Array(2 * DRAWS);

/**
 * Plays one minute: each side has one possession (in random order) and, rarely, a penalty. λ sets
 * the chance that a possession ends with a shot; the attributes only decide who acts and how well
 * compared with the own eleven, so the team's strength (already in λ) counts once. The goalkeeper's
 * shot stopping is in λ too. Counters are added to the slots' `stats`; the goals are returned as
 * events, the caller keeps the score. `rng` is the minute's own stream; the draws that decide the
 * goals come first and in a fixed order, so a change never shifts the other draws of the minute
 * (the scorer and his chance still depend on who is on the pitch).
 */
export function playMinute(
	rng: Rng,
	home: MinuteSide,
	away: MinuteSide,
	model: MatchEventModel = MATCH_EVENT_MODEL,
): MinuteEvent[] {
	const homeFirst = rng() < 0.5;
	for (let i = 0; i < draws.length; i++) draws[i] = rng();
	const events: MinuteEvent[] = [];
	if (homeFirst) {
		attack(rng, home, away, "home", draws, 0, model, events);
		attack(rng, away, home, "away", draws, DRAWS, model, events);
	} else {
		attack(rng, away, home, "away", draws, DRAWS, model, events);
		attack(rng, home, away, "home", draws, 0, model, events);
	}
	return events;
}
