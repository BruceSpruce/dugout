// Live match minute by minute: a deterministic replay of (setup, seed, changes) up to a minute,
// with an AI coach, in-match fatigue, player events and every minute played action by action
// (match-events.ts): goals, shots and player statistics come from there.
// A knockout match that is level after 90' goes on to extra time and, if still level, penalties
// (without extra time: penalties straight after 90'). With tieBreak "home" the home side goes through
// instead of the penalties.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { PlayerAttributes } from "./attributes";
import {
	expectedGoalsRatings,
	MATCH_MODEL,
	type MatchModel,
	neutralModel,
	type Ratings,
} from "./match";
import {
	addCounters,
	bookedFoul,
	type EventSide,
	type EventSlot,
	eventSide,
	MATCH_EVENT_MODEL,
	type MatchEventModel,
	newCounters,
	type PlayerMatchStats,
	playMinute,
	refreshSkills,
	type ShotOutcome,
	type StatCounters,
	statsOf,
} from "./match-events";
import { matchRating } from "./match-rating";
import { penaltyShootout, type Shootout } from "./penalties";
import {
	applyLiveOutcome,
	drawInjuryDuration,
	eventProbabilities,
	fitnessShare,
	freshState,
	injuryChance,
	liveFitness,
	type PlayerState,
	type RedCard,
	STATE_MODEL,
	type StateModel,
	updateForm,
} from "./player-state";
import { createRng, type Rng } from "./rng";
import {
	bestElevenFor,
	effectiveSlotOverall,
	FORMATIONS,
	type FormationId,
	OUT_OF_POSITION_FACTOR,
	ROLE_POSITION,
	type Role,
	ratingsFromValues,
	type Style,
	type Tactic,
	type TacticShift,
	tacticShift,
	teamRatings,
} from "./tactics";

/**
 * In-match fatigue is `state.fitnessCost` per 90 minutes of fitness (live fitness, liveFitness); a
 * player's value is his pre-match value scaled by live / kickoff fitness (liveValue) and, after he
 * came on, by his boost (`impulse`).
 */
export type LiveModel = {
	/** First minute in which the AI coach makes fatigue substitutions. */
	aiSubFrom: number;
	/** Minimum minutes between two AI fatigue substitutions of one side. */
	aiSubGap: number;
	/** Fatigue substitutions per AI side (injury substitutions do not count). */
	aiFatigueSubs: number;
	/** A fatigue substitution needs the bench player to be better by more than this many points. */
	aiSubMargin: number;
	/** Substitutions per side per match; one more in extra time. */
	maxSubs: number;
	/** Bench size of an AI lineup. */
	benchSize: number;
	/**
	 * Boost of a player who comes on after kickoff, drawn once per substitute: its size (share of
	 * his value and condition) and the minutes over which it fades to nothing.
	 */
	impulse: { bonus: [number, number]; minutes: [number, number] };
	match: MatchModel;
	events: MatchEventModel;
	state: StateModel;
};

/**
 * Tuned 2026-11-15 on PL 2024 (`npm run live:calibration -- --league 39 --season 2024`, 3800 matches,
 * seed 1, AI on both sides, freshState): goals 2.59 (kickoff score 2.62), home wins 44.3% (42.8),
 * draws 25.3% (24.1), subs 5.20, yellows 4.10, reds 0.139, injuries 1.45 per match. fatiguePer90 6 -> 10
 * so that fresh substitutes matter (same gates within 0.1); aiSubMargin 0 -> 1 stopped swaps of equal
 * players. Synthetic test league (1.4): goals 2.61, home 44.8%, draws 24.2%.
 *
 * Since match-simulation (2026-12-03) the score comes from the event engine (match-events.ts);
 * PL 2024 after the refit, same command: goals 2.93 (grid 2.92), home wins 43.4% (45.8), draws
 * 25.0% (22.4); the other values of this model were kept.
 *
 * impulse (sub-impulse-cards, 2026-12-25), PL 2024 after the refit, seeds 1-5: goals 2.85-2.96, draws
 * 22.8-24.4%, subs 4.14-4.16, sd of the season mean ratings 0.29-0.30 (limit 0.30; 0.29 before it).
 */
export const LIVE_MODEL: LiveModel = {
	aiSubFrom: 60,
	aiSubGap: 5,
	aiFatigueSubs: 3,
	aiSubMargin: 1,
	maxSubs: 5,
	benchSize: 9,
	impulse: { bonus: [0.05, 0.15], minutes: [5, 15] },
	match: MATCH_MODEL,
	events: MATCH_EVENT_MODEL,
	state: STATE_MODEL,
};

/**
 * Value of a player on the pitch: his pre-match value (`overall` = effectiveOverall at kickoff
 * fitness) x live / kickoff fitness x the position factor; never overall x live / 100 (that would
 * count the kickoff fitness twice). 0 at kickoff fitness 0.
 */
export function liveValue(
	overall: number,
	kickoff: number,
	minutesPlayed: number,
	factor: number,
	model: StateModel = STATE_MODEL,
): number {
	if (kickoff <= 0) return 0;
	return (
		(overall * liveFitness(kickoff, minutesPlayed, model) * factor) / kickoff
	);
}

/** Condition in the event engine: live fitness share x the position factor (kickoff: fitness / 100). */
export function liveCondition(
	kickoff: number,
	minutesPlayed: number,
	factor: number,
	model: StateModel = STATE_MODEL,
): number {
	return fitnessShare(liveFitness(kickoff, minutesPlayed, model)) * factor;
}

/** A substitute's drawn boost: share at its full size and its length in minutes. */
export type Impulse = { bonus: number; minutes: number };

/** impulseFactor on the two numbers of an Impulse (0 minutes = none), for the per-minute loop. */
const boostFactor = (
	bonus: number,
	minutes: number,
	minutesPlayed: number,
): number => {
	// At the minute he comes on (0 played) the view shows the boost of his first minute.
	const p = Math.max(1, minutesPlayed);
	return p > minutes ? 1 : 1 + bonus * (1 - (p - 1) / minutes);
};

/**
 * Factor on a player's value and condition after `minutesPlayed` on the pitch: the whole boost in
 * his first minute, then fading linearly; 1 after its length or without one.
 */
export function impulseFactor(
	impulse: Impulse | undefined,
	minutesPlayed: number,
): number {
	return impulse
		? boostFactor(impulse.bonus, impulse.minutes, minutesPlayed)
		: 1;
}

/** Position factor of a player in a slot of `role`: 1 in position, OUT_OF_POSITION_FACTOR outside. */
const positionFactor = (role: Role, player: PlayerAttributes): number =>
	ROLE_POSITION[role] === player.position ? 1 : OUT_OF_POSITION_FACTOR;

export type Side = "home" | "away";

export type LiveTeam = {
	clubId: number;
	tactic: Tactic;
	/** One entry per slot of FORMATIONS[tactic.formation], in slot order; null = empty slot. */
	eleven: (PlayerAttributes | null)[];
	bench: PlayerAttributes[];
	/**
	 * Shift of attack and defense for the whole match (coach effect, coachRatingOffset), added
	 * after teamRatings, so red cards do not shrink it; missing (rows stored before it) = 0.
	 */
	ratingOffset?: number;
};

/**
 * A match that has to produce a winner (final) or the second leg of a two-legged tie: level after
 * 90' (on aggregate) means extra time, level after 120' means penalties (or `tieBreak`).
 */
export type Knockout = {
	/** Goals of THIS match's home and away club in the first leg; missing = a single match. */
	firstLeg?: { home: number; away: number };
	/**
	 * false = the first leg of a two-legged tie: 90 minutes and any result, no extra time, no
	 * penalties. Missing = the match decides the tie.
	 */
	decides?: false;
	/** Neutral pitch: no home advantage. */
	neutral?: boolean;
	/** false = no extra time: level after 90' goes straight to penalties; missing = extra time. */
	extraTime?: boolean;
	/**
	 * What decides a tie still level at the end of the match. "home": this match's home side goes
	 * through without a shootout (the club placed higher plays the second leg at home); no random
	 * draw. Missing = "penalties".
	 */
	tieBreak?: "penalties" | "home";
	/**
	 * false = yellow cards of this match count toward neither the yellow count nor yellow bans
	 * (cup match); reds and injuries count as always. Missing = true.
	 */
	countYellows?: boolean;
};

export type LiveSetup = {
	round: number;
	/** The side the user coaches; null = AI coaches both sides (calibration, tests). */
	userSide: Side | null;
	home: LiveTeam;
	away: LiveTeam;
	/** Pre-match state (after beforeRound) per playerId; overall in the teams is already effectiveOverall. Missing = freshState. */
	states: Record<number, PlayerState>;
	/** Rounds in the season (yellow-card ban cutoffs); missing in rows stored before it = 38. */
	totalRounds?: number;
	/**
	 * Match model the match started with (the version's fitted model); every replay uses it, so a
	 * later refit of the league does not change a match in progress. Missing = the caller's
	 * `model.match` (rows stored before it played MATCH_MODEL).
	 */
	matchModel?: MatchModel;
	/** Missing = a league match: 90 minutes, any result. */
	knockout?: Knockout;
};

/** True when `score` (with the first leg, if any) leaves the tie level. */
export function isLevel(
	knockout: Knockout,
	score: { home: number; away: number },
): boolean {
	const first = knockout.firstLeg ?? { home: 0, away: 0 };
	return score.home + first.home === score.away + first.away;
}

/** True for a knockout match that plays extra time when level after 90'. */
const hasExtraTime = (setup: Pick<LiveSetup, "knockout">): boolean =>
	setup.knockout !== undefined &&
	setup.knockout.decides !== false &&
	setup.knockout.extraTime !== false;

/**
 * Last minute of the match given the score after 90': 120 for a knockout match with extra time
 * still level; 90 otherwise (a level knockout match without extra time goes to penalties at 90).
 */
export function endMinuteOf(
	setup: Pick<LiveSetup, "knockout">,
	score90: { home: number; away: number },
): typeof FULL_TIME | typeof EXTRA_TIME_END {
	return setup.knockout &&
		hasExtraTime(setup) &&
		isLevel(setup.knockout, score90)
		? EXTRA_TIME_END
		: FULL_TIME;
}

/** Latest possible end of the match before it is played: 120 with extra time, else 90. */
export function lastMinuteOf(
	setup: Pick<LiveSetup, "knockout">,
): typeof FULL_TIME | typeof EXTRA_TIME_END {
	return hasExtraTime(setup) ? EXTRA_TIME_END : FULL_TIME;
}

/** Ratings shifted by the team's ratingOffset (missing = 0). */
function shifted(r: Ratings, team: LiveTeam): Ratings {
	const offset = team.ratingOffset ?? 0;
	return offset === 0
		? r
		: { attack: r.attack + offset, defense: r.defense + offset };
}

/**
 * Ratings of both elevens at kickoff (minute 0: value = overall, no fatigue), from the setup's
 * elevens and tactics; no RNG. The Replay constructor uses it too, so they cannot diverge.
 */
export function kickoffRatings(setup: LiveSetup): {
	home: Ratings;
	away: Ratings;
} {
	const of = (team: LiveTeam): Ratings =>
		shifted(
			teamRatings(
				FORMATIONS[team.tactic.formation].map((role, i) => ({
					role,
					player: team.eleven[i] ?? null,
				})),
				team.tactic,
			),
			team,
		);
	return { home: of(setup.home), away: of(setup.away) };
}

export type LiveChange =
	| {
			minute: number;
			by: "player" | "ai";
			kind: "sub";
			out: number;
			in: number;
	  }
	| {
			minute: number;
			by: "player";
			kind: "tactic";
			formation: FormationId;
			style: Style;
	  }
	| {
			/** From the end of this minute the AI coaches the user's side (exit, abandoned match). */
			minute: number;
			by: "ai";
			kind: "takeover";
	  };

/** Why a change of the user's side is rejected; the UI translates the code (errors.<code>). */
export type LiveChangeErrorCode =
	| "notCoaching"
	| "matchOver"
	| "aiInCharge"
	| "unknownFormation"
	| "subOutNotOnPitch"
	| "subInNotOnBench"
	| "subsLimit"
	| "changeNotCurrentMinute";

/** Plain, serialisable error data: a code plus ICU params (subsLimit: `max`). */
export type LiveChangeError = {
	code: LiveChangeErrorCode;
	params?: Record<string, string | number>;
};

export type LiveEventKind =
	| "goal"
	/** Shot that is not a goal (an in-match penalty has `penalty`). */
	| "shot"
	/** Mistake of `playerId` that leads to the goal that follows; `side` is his side. */
	| "error"
	| "yellow"
	| "second-yellow"
	| "red"
	| "injury"
	| "sub"
	| "tactic"
	| "half-time"
	/** End of a match decided in 90 minutes. */
	| "full-time"
	/** Minute 90 of a match going to extra time (instead of full-time). */
	| "extraTimeStart"
	| "extraTimeHalf"
	| "extraTimeEnd"
	/** One kick of the shootout (minute 120). */
	| "penalty"
	| "shootoutEnd"
	/** Knockout.tieBreak "home": the level tie goes to `side` without a shootout. */
	| "tieDecided";

export type LiveEvent = {
	minute: number;
	/** null for the period markers (half-time, full-time, extraTime...); shootoutEnd, tieDecided: the winner. */
	side: Side | null;
	kind: LiveEventKind;
	/**
	 * Scorer, shooter, carded or injured player, player going off (sub), penalty taker; null for the
	 * period markers, tactic, shootoutEnd and tieDecided.
	 */
	playerId: number | null;
	/** goal: the assisting player, null without an assist. */
	assistPlayerId?: number | null;
	/** goal, shot: from an in-match penalty (kind "penalty" is a kick of the shootout). */
	penalty?: boolean;
	/** shot */
	outcome?: ShotOutcome;
	/** Player coming on (sub). */
	inPlayerId?: number;
	/** Who made the substitution. */
	by?: "player" | "ai";
	formation?: FormationId;
	style?: Style;
	/** penalty: goal or miss. */
	scored?: boolean;
	/** penalty: shootout score after this kick; shootoutEnd: the final one. */
	penalties?: { home: number; away: number };
};

export type LiveSlot = {
	role: Role;
	playerId: number | null;
	/**
	 * Current value on the pitch: pre-match overall x live / kickoff fitness x the substitute's
	 * boost (0 for an empty slot).
	 */
	value: number;
	/** Live fitness 0-100 (kickoff fitness minus the in-match drop; 0 for an empty slot). */
	fitness: number;
	/** Current boost of a substitute as a share of his value; 0 without one. */
	impulse: number;
};

export type LivePlayerOutcome = {
	playerId: number;
	clubId: number;
	minutes: number;
	yellow: boolean;
	red: RedCard;
	/** Injury length in matches, 0 = none. */
	injured: number;
	state: PlayerState;
	stats: PlayerMatchStats;
	/** Match rating (3.0-10.0, one decimal), null below 10 minutes of the 90. */
	rating: number | null;
};

export type LiveOutcome = {
	/** Post-match state of every player who played (cards, injury, fitness x minutes, form). */
	players: LivePlayerOutcome[];
	/** Player ids who were on the pitch, home first. */
	played: number[];
	/** The match went to extra time (120 minutes). */
	extraTime: boolean;
	/**
	 * Shootout score; missing = no shootout. A tie level after extra time without one was decided by
	 * Knockout.tieBreak "home".
	 */
	penalties?: { home: number; away: number };
};

export type LiveSideView = {
	slots: LiveSlot[];
	tactic: Tactic;
	/** Bench players still able to come on. */
	bench: number[];
	subsLeft: number;
	/** Injured players who left with their slot still empty (a sub may replace them). */
	vacancies: number[];
	/** Expected goals per 90 at the current lineups (for the next minute). */
	lambda: number;
};

export type LiveResult = {
	minute: number;
	events: LiveEvent[];
	score: { home: number; away: number };
	onPitch: { home: LiveSlot[]; away: LiveSlot[] };
	subsLeft: { home: number; away: number };
	sides: { home: LiveSideView; away: LiveSideView };
	finished: boolean;
	/** Sums per side and the statistics so far of every player who has been on the pitch. */
	stats: {
		home: PlayerMatchStats;
		away: PlayerMatchStats;
		players: Record<number, PlayerMatchStats>;
	};
	/**
	 * Rating so far of every player who has been on the pitch (also after he left it); null below 10
	 * minutes of the 90. The result of the match counts only when `finished`.
	 */
	ratings: Record<number, number | null>;
	outcome?: LiveOutcome;
};

export const FULL_TIME = 90;
export const EXTRA_TIME_END = 120;
/** Players of a side. */
const FORMATION_SIZE = 11;
const HALF_TIME = 45;
const EXTRA_TIME_HALF = 105;

// --- rng sub-streams ---------------------------------------------------------------------

// Stream keys 1-3 and 5-7 belonged to the goals drawn before the match; not reused.
const STREAM_PLAYER = 4;
// Player events of extra time and penalties draw only from their own streams: minutes 1..90 do not change.
const STREAM_PLAYER_ET = 8;
const STREAM_PENS = 9;
/** One stream per minute: what happens in a minute never shifts the draws of another one. */
const STREAM_MINUTE = 10;
/** Boost of a substitute, per player, so it moves no other draw. */
const STREAM_IMPULSE = 11;

function mix(h: number, x: number): number {
	let v = Math.imul(h ^ (x >>> 0), 0x9e3779b1);
	v ^= v >>> 16;
	v = Math.imul(v, 0x85ebca6b);
	v ^= v >>> 13;
	v = Math.imul(v, 0xc2b2ae35);
	v ^= v >>> 16;
	return v >>> 0;
}

/** Seed of an independent sub-stream of a match seed (e.g. per side, per player). */
export function deriveSeed(seed: number, ...keys: number[]): number {
	let h = mix(0x811c9dc5, seed);
	for (const k of keys) h = mix(h, k);
	return h;
}

const streamOf = (seed: number, ...keys: number[]): Rng =>
	createRng(deriveSeed(seed, ...keys));

/** Minute uniform in (from, end]. */
const minuteAfter = (from: number, u: number, end: number = FULL_TIME) =>
	from + 1 + Math.floor(u * (end - from));

// --- AI lineup ------------------------------------------------------------------------------

/** AI lineup: best eleven for the tactic and the `benchSize` best remaining players by overall. */
export function aiLiveTeam(
	clubId: number,
	available: PlayerAttributes[],
	tactic: Tactic,
	benchSize: number = LIVE_MODEL.benchSize,
): LiveTeam {
	const eleven = bestElevenFor(available, tactic.formation).map(
		(s) => s.player,
	);
	const taken = new Set(eleven.flatMap((p) => (p ? [p.playerId] : [])));
	const bench = available
		.filter((p) => !taken.has(p.playerId))
		.sort((a, b) => b.overall - a.overall || a.playerId - b.playerId)
		.slice(0, benchSize);
	return { clubId, tactic, eleven, bench };
}

// --- replay ---------------------------------------------------------------------------------

type Timeline = {
	entry: number;
	yellow?: number;
	secondYellow?: number;
	red?: number;
	injury?: number;
	injuryLength: number;
};

type PlayerLog = {
	entry: number;
	exit?: number;
	yellow: boolean;
	red: RedCard;
	injured: number;
};

type SlotState = { role: Role; playerId: number | null };

type SideState = {
	side: Side;
	team: LiveTeam;
	ai: boolean;
	tactic: Tactic;
	slots: SlotState[];
	bench: number[];
	subsUsed: number;
	aiFatigueSubs: number;
	lastAiSub: number;
	vacancies: number[];
	/** Ratings part of the tactic. */
	shift: TacticShift;
	/** The players on the pitch prepared for playMinute; null after a change of the lineup. */
	pitch: Pitch | null;
	/** Best bench player per role; bench players are fresh, so it changes only with the bench. */
	bestCache: Map<Role, { id: number; value: number } | null>;
};

/** The filled slots of a side in slot order, with the values of the current minute. */
type Pitch = {
	side: EventSide;
	/** Position factor of the slot (1 in position, OUT_OF_POSITION_FACTOR outside). */
	factor: Float64Array;
	/** Kickoff fitness and minute of entry. */
	kickoff: Float64Array;
	entry: Float64Array;
	/** The substitute's Impulse; 0 minutes = none. */
	bonus: Float64Array;
	boostMinutes: Float64Array;
	/** liveValue of the current minute (position factor and boost included). */
	value: Float64Array;
};

class Replay {
	readonly players = new Map<number, PlayerAttributes>();
	readonly clubOf = new Map<number, number>();
	readonly timelines = new Map<number, Timeline>();
	readonly logs = new Map<number, PlayerLog>();
	/** Boosts of the players who came on after kickoff. */
	private readonly impulses = new Map<number, Impulse>();
	/** Statistics of every player who has been on the pitch. */
	readonly stats = new Map<number, StatCounters>();
	readonly events: LiveEvent[] = [];
	/** Minutes with at least one drawn player event (skips quiet minutes). */
	private readonly eventMinutes = new Set<number>();
	readonly score = { home: 0, away: 0 };
	readonly home: SideState;
	readonly away: SideState;
	/** Stream of the minute being replayed. */
	private rng: Rng;
	/** setup.matchModel ?? model.match; without home advantage on a neutral pitch. */
	readonly match: MatchModel;
	/** Minute being replayed (0 = kickoff). */
	minute = 0;
	/** Last minute of the match; known from minute 90 on (FULL_TIME before it). */
	end: typeof FULL_TIME | typeof EXTRA_TIME_END = FULL_TIME;
	/** Result of the penalties, set at the end of minute 120 of a tie still level. */
	shootout?: Shootout;

	constructor(
		readonly setup: LiveSetup,
		readonly seed: number,
		readonly model: LiveModel,
	) {
		const match = setup.matchModel ?? model.match;
		this.match = setup.knockout?.neutral ? neutralModel(match) : match;
		this.rng = streamOf(seed, STREAM_MINUTE, 0);
		for (const team of [setup.home, setup.away]) {
			for (const p of [...team.eleven, ...team.bench]) {
				if (!p) continue;
				this.players.set(p.playerId, p);
				this.clubOf.set(p.playerId, team.clubId);
			}
		}
		this.home = this.sideState("home", setup.home);
		this.away = this.sideState("away", setup.away);
		for (const s of [this.home, this.away]) {
			for (const slot of s.slots) {
				if (slot.playerId !== null) this.enter(slot.playerId, 0);
			}
		}
	}

	private sideState(side: Side, team: LiveTeam): SideState {
		const roles = FORMATIONS[team.tactic.formation];
		return {
			side,
			team,
			ai: this.setup.userSide !== side,
			tactic: team.tactic,
			slots: roles.map((role, i) => ({
				role,
				playerId: team.eleven[i]?.playerId ?? null,
			})),
			bench: team.bench.map((p) => p.playerId),
			subsUsed: 0,
			aiFatigueSubs: 0,
			lastAiSub: Number.NEGATIVE_INFINITY,
			vacancies: [],
			shift: tacticShift(team.tactic),
			pitch: null,
			bestCache: new Map(),
		};
	}

	/**
	 * Player comes on at `minute` (0 = kickoff): draws his events for (minute, 90] from his own
	 * stream, and in a knockout match those of extra time from another one.
	 */
	private enter(playerId: number, minute: number) {
		const player = this.players.get(playerId);
		if (!player) return;
		const rng = streamOf(this.seed, STREAM_PLAYER, playerId);
		const p = eventProbabilities(player, this.model.state);
		const share = (FULL_TIME - minute) / FULL_TIME;
		const kickoff = this.fitnessOf(playerId);
		const uYellow = rng();
		const uSecond = rng();
		const uRed = rng();
		const uInjury = rng();
		const mYellow = minuteAfter(minute, rng());
		const uSecondMinute = rng();
		const mRed = minuteAfter(minute, rng());
		const mInjury = minuteAfter(minute, rng());
		const injuryLength = drawInjuryDuration(rng, this.model.state);
		const t: Timeline = { entry: minute, injuryLength };
		if (uYellow < p.yellow * share) {
			t.yellow = mYellow;
			if (uSecond < p.secondYellowShare && mYellow < FULL_TIME) {
				t.secondYellow = minuteAfter(mYellow, uSecondMinute);
			}
		}
		if (t.secondYellow === undefined && uRed < p.red * share) t.red = mRed;
		if (
			uInjury <
			injuryChance(player, kickoff, 0, FULL_TIME - minute, this.model.state)
		) {
			t.injury = mInjury;
		}
		if (hasExtraTime(this.setup)) {
			this.drawExtraTimeEvents(playerId, player, kickoff, p, t);
		}
		for (const m of [t.yellow, t.secondYellow, t.red, t.injury]) {
			if (m !== undefined) this.eventMinutes.add(m);
		}
		this.timelines.set(playerId, t);
		this.logs.set(playerId, {
			entry: minute,
			yellow: false,
			red: "none",
			injured: 0,
		});
		this.stats.set(playerId, newCounters());
		if (minute > 0) this.impulses.set(playerId, this.drawImpulse(playerId));
	}

	private drawImpulse(playerId: number): Impulse {
		const rng = streamOf(this.seed, STREAM_IMPULSE, playerId);
		const [low, high] = this.model.impulse.bonus;
		const [from, to] = this.model.impulse.minutes;
		return {
			bonus: low + rng() * (high - low),
			minutes: from + Math.floor(rng() * (to - from + 1)),
		};
	}

	/**
	 * Events of the player's part of extra time, added to the empty fields of his timeline. A player
	 * already booked in the 90 minutes can only get a second yellow, not a new first one.
	 */
	private drawExtraTimeEvents(
		playerId: number,
		player: PlayerAttributes,
		kickoff: number,
		p: ReturnType<typeof eventProbabilities>,
		t: Timeline,
	) {
		const from = Math.max(t.entry, FULL_TIME);
		const share = (EXTRA_TIME_END - from) / FULL_TIME;
		if (share <= 0) return;
		const rng = streamOf(this.seed, STREAM_PLAYER_ET, playerId);
		const uYellow = rng();
		const uSecond = rng();
		const uRed = rng();
		const uInjury = rng();
		const mYellow = minuteAfter(from, rng(), EXTRA_TIME_END);
		const uSecondMinute = rng();
		const mRed = minuteAfter(from, rng(), EXTRA_TIME_END);
		const mInjury = minuteAfter(from, rng(), EXTRA_TIME_END);
		const injuryLength = drawInjuryDuration(rng, this.model.state);
		if (t.yellow !== undefined) {
			if (
				t.secondYellow === undefined &&
				uSecond < p.secondYellowShare * share
			) {
				t.secondYellow = mYellow;
			}
		} else if (uYellow < p.yellow * share) {
			t.yellow = mYellow;
			if (uSecond < p.secondYellowShare && mYellow < EXTRA_TIME_END) {
				t.secondYellow = minuteAfter(mYellow, uSecondMinute, EXTRA_TIME_END);
			}
		}
		if (
			t.secondYellow === undefined &&
			t.red === undefined &&
			uRed < p.red * share
		) {
			t.red = mRed;
		}
		if (
			t.injury === undefined &&
			uInjury <
				injuryChance(
					player,
					kickoff,
					from - t.entry,
					EXTRA_TIME_END - t.entry,
					this.model.state,
				)
		) {
			t.injury = mInjury;
			t.injuryLength = injuryLength;
		}
	}

	private fitnessOf(playerId: number): number {
		return (this.setup.states[playerId] ?? freshState()).fitness;
	}

	/** Minutes the player has been on the pitch by `minute` (0 before he comes on). */
	private playedBy(playerId: number, minute: number): number {
		const entry = this.logs.get(playerId)?.entry ?? minute;
		return Math.max(0, minute - entry);
	}

	/** The player's boost factor at `minute` (impulseFactor). */
	boost(playerId: number, minute: number): number {
		return impulseFactor(
			this.impulses.get(playerId),
			this.playedBy(playerId, minute),
		);
	}

	/** Pre-match overall x live / kickoff fitness x boost at `minute` (no position factor). */
	value(playerId: number, minute: number): number {
		const p = this.players.get(playerId);
		if (!p) return 0;
		return (
			liveValue(
				p.overall,
				this.fitnessOf(playerId),
				this.playedBy(playerId, minute),
				1,
				this.model.state,
			) * this.boost(playerId, minute)
		);
	}

	/**
	 * The player's current value in a slot of `role` (liveValue with the position factor), without
	 * copying. Without the boost: it serves only the AI's choice of a substitution.
	 */
	slotValue(role: Role, playerId: number, minute: number): number {
		const p = this.players.get(playerId);
		if (!p) return 0;
		return liveValue(
			p.overall,
			this.fitnessOf(playerId),
			this.playedBy(playerId, minute),
			positionFactor(role, p),
			this.model.state,
		);
	}

	/** The players on the pitch, prepared again after a change of the lineup. */
	private pitchOf(s: SideState): Pitch {
		if (s.pitch) return s.pitch;
		const slots: EventSlot[] = [];
		const factor = new Float64Array(FORMATION_SIZE);
		const kickoff = new Float64Array(FORMATION_SIZE);
		const entry = new Float64Array(FORMATION_SIZE);
		const bonus = new Float64Array(FORMATION_SIZE);
		const boostMinutes = new Float64Array(FORMATION_SIZE);
		for (const slot of s.slots) {
			if (slot.playerId === null) continue;
			const player = this.players.get(slot.playerId);
			const stats = this.stats.get(slot.playerId);
			if (!player || !stats) continue;
			const i = slots.length;
			factor[i] = positionFactor(slot.role, player);
			kickoff[i] = this.fitnessOf(slot.playerId);
			entry[i] = this.logs.get(slot.playerId)?.entry ?? 0;
			const impulse = this.impulses.get(slot.playerId);
			bonus[i] = impulse?.bonus ?? 0;
			boostMinutes[i] = impulse?.minutes ?? 0;
			slots.push({ role: slot.role, player, stats });
		}
		s.pitch = {
			side: eventSide(slots, this.model.events),
			factor,
			kickoff,
			entry,
			bonus,
			boostMinutes,
			value: new Float64Array(FORMATION_SIZE),
		};
		return s.pitch;
	}

	/** Values and conditions of the side at `minute` and its ratings, without copying players. */
	ratings(s: SideState, minute: number): Ratings {
		const { side, factor, kickoff, entry, bonus, boostMinutes, value } =
			this.pitchOf(s);
		const state = this.model.state;
		for (let i = 0; i < side.slots.length; i++) {
			const { player } = side.slots[i] as EventSlot;
			const played = Math.max(0, minute - (entry[i] as number));
			const f0 = kickoff[i] as number;
			const k = factor[i] as number;
			const boost = boostFactor(
				bonus[i] as number,
				boostMinutes[i] as number,
				played,
			);
			value[i] = liveValue(player.overall, f0, played, k, state) * boost;
			side.condition[i] = liveCondition(f0, played, k, state) * boost;
		}
		return shifted(ratingsFromValues(side.slots, value, s.shift), s.team);
	}

	lambdas(minute: number): { home: number; away: number } {
		return expectedGoalsRatings(
			this.ratings(this.home, minute),
			this.ratings(this.away, minute),
			this.match,
		);
	}

	private sideOf(side: Side): SideState {
		return side === "home" ? this.home : this.away;
	}

	private push(e: LiveEvent) {
		this.events.push(e);
	}

	private playMinuteAt(minute: number) {
		this.rng = streamOf(this.seed, STREAM_MINUTE, minute);
		const lambda = this.lambdas(minute);
		const home = this.pitchOf(this.home).side;
		const away = this.pitchOf(this.away).side;
		refreshSkills(home);
		refreshSkills(away);
		const events = playMinute(
			this.rng,
			{ side: home, lambda: lambda.home, goals: this.score.home },
			{ side: away, lambda: lambda.away, goals: this.score.away },
			this.model.events,
		);
		for (const e of events) {
			if (e.kind === "goal") this.score[e.side]++;
			this.push({ minute, ...e });
		}
	}

	/** Statistics of a card: the card and the foul behind it. */
	private booked(s: SideState, playerId: number, card: "yellow" | "red") {
		const stats = this.stats.get(playerId);
		if (!stats) return;
		const other = s.side === "home" ? this.away : this.home;
		bookedFoul(this.rng, stats, this.pitchOf(other).side, card);
	}

	/** Leaves the pitch (red, injury, sub): the slot is emptied, logs record the exit minute. */
	private leave(s: SideState, playerId: number, minute: number) {
		for (const slot of s.slots) {
			if (slot.playerId === playerId) slot.playerId = null;
		}
		s.pitch = null;
		const log = this.logs.get(playerId);
		if (log) log.exit = minute;
	}

	private playerEventsAt(minute: number) {
		if (!this.eventMinutes.has(minute)) return;
		for (const s of [this.home, this.away]) {
			for (const slot of [...s.slots]) {
				const id = slot.playerId;
				if (id === null) continue;
				const t = this.timelines.get(id);
				const log = this.logs.get(id);
				if (!t || !log) continue;
				if (t.yellow === minute) {
					log.yellow = true;
					this.booked(s, id, "yellow");
					this.push({ minute, side: s.side, kind: "yellow", playerId: id });
				}
				if (t.secondYellow === minute) {
					log.red = "second-yellow";
					this.booked(s, id, "red");
					this.push({
						minute,
						side: s.side,
						kind: "second-yellow",
						playerId: id,
					});
					this.leave(s, id, minute);
					continue;
				}
				if (t.red === minute) {
					log.red = "straight";
					this.booked(s, id, "red");
					this.push({ minute, side: s.side, kind: "red", playerId: id });
					this.leave(s, id, minute);
					continue;
				}
				if (t.injury === minute) {
					log.injured = t.injuryLength;
					this.push({ minute, side: s.side, kind: "injury", playerId: id });
					const index = s.slots.indexOf(slot);
					this.leave(s, id, minute);
					if (s.ai) this.aiInjurySub(s, index, id, minute);
					else s.vacancies.push(id);
				}
			}
		}
	}

	/** maxSubs, plus one in minutes 91-119 of a match that went to extra time. */
	private subsLimit(): number {
		const inExtraTime =
			this.end === EXTRA_TIME_END &&
			this.minute > FULL_TIME &&
			this.minute < EXTRA_TIME_END;
		return this.model.maxSubs + (inExtraTime ? 1 : 0);
	}

	/** Substitutions the side can still make at the replayed minute. */
	subsLeft(s: SideState): number {
		return Math.max(0, this.subsLimit() - s.subsUsed);
	}

	/** Bench player with the best value in the slot (ties by bench order). */
	bestFor(
		s: SideState,
		role: Role,
		minute: number,
	): { id: number; value: number } | null {
		const cached = s.bestCache.get(role);
		if (cached !== undefined) return cached;
		let best: { id: number; value: number } | null = null;
		for (const id of s.bench) {
			const v = this.slotValue(role, id, minute);
			if (!best || v > best.value) best = { id, value: v };
		}
		s.bestCache.set(role, best);
		return best;
	}

	private substitute(
		s: SideState,
		slotIndex: number,
		outId: number,
		inId: number,
		minute: number,
		by: "player" | "ai",
	) {
		const slot = s.slots[slotIndex];
		if (!slot) return;
		if (slot.playerId === outId) this.leave(s, outId, minute);
		slot.playerId = inId;
		s.pitch = null;
		s.bench = s.bench.filter((id) => id !== inId);
		s.bestCache.clear();
		s.vacancies = s.vacancies.filter((id) => id !== outId);
		s.subsUsed++;
		this.enter(inId, minute);
		this.push({
			minute,
			side: s.side,
			kind: "sub",
			playerId: outId,
			inPlayerId: inId,
			by,
		});
	}

	private aiInjurySub(
		s: SideState,
		slotIndex: number,
		outId: number,
		minute: number,
	) {
		const slot = s.slots[slotIndex];
		if (!slot || this.subsLeft(s) === 0) return;
		const best = this.bestFor(s, slot.role, minute);
		if (!best) return;
		this.substitute(s, slotIndex, outId, best.id, minute, "ai");
	}

	private aiFatigueSubAt(s: SideState, minute: number) {
		if (
			!s.ai ||
			minute < this.model.aiSubFrom ||
			minute >= this.end ||
			s.aiFatigueSubs >= this.model.aiFatigueSubs ||
			this.subsLeft(s) === 0 ||
			minute - s.lastAiSub < this.model.aiSubGap
		) {
			return;
		}
		let pick: { index: number; out: number; in: number; gain: number } | null =
			null;
		for (const [index, slot] of s.slots.entries()) {
			if (slot.playerId === null) continue;
			const p = this.players.get(slot.playerId);
			// A player who came on is never taken off again by the AI.
			if (!p || (this.logs.get(slot.playerId)?.entry ?? 0) > 0) continue;
			const current = this.slotValue(slot.role, slot.playerId, minute);
			const best = this.bestFor(s, slot.role, minute);
			if (!best) continue;
			const gain = best.value - current;
			if (gain > this.model.aiSubMargin && (!pick || gain > pick.gain)) {
				pick = { index, out: slot.playerId, in: best.id, gain };
			}
		}
		if (!pick) return;
		this.substitute(s, pick.index, pick.out, pick.in, minute, "ai");
		s.aiFatigueSubs++;
		s.lastAiSub = minute;
	}

	/** Checks a change of the user's side against the state at the end of its minute; null = valid. */
	check(change: LiveChange, minute: number): LiveChangeError | null {
		const side = this.setup.userSide;
		if (side === null) return { code: "notCoaching" };
		if (minute >= this.end) return { code: "matchOver" };
		const s = this.sideOf(side);
		if (s.ai) return { code: "aiInCharge" };
		if (change.kind === "takeover") return null;
		if (change.kind === "tactic") {
			if (!(change.formation in FORMATIONS))
				return { code: "unknownFormation" };
			return null;
		}
		const onPitch = s.slots.some((x) => x.playerId === change.out);
		if (!onPitch && !s.vacancies.includes(change.out)) {
			return { code: "subOutNotOnPitch" };
		}
		if (!s.bench.includes(change.in)) {
			return { code: "subInNotOnBench" };
		}
		if (this.subsLeft(s) === 0) {
			return { code: "subsLimit", params: { max: this.subsLimit() } };
		}
		return null;
	}

	/** Applies a change of the user's side (AI-made subs for the user's injured player included). */
	apply(change: LiveChange, minute: number) {
		const side = this.setup.userSide;
		if (side === null || this.check(change, minute) !== null) return;
		const s = this.sideOf(side);
		if (change.kind === "takeover") {
			// AI rules from now on; open vacancies are filled at once, within the subs limit. No event.
			s.ai = true;
			for (const outId of [...s.vacancies]) {
				if (this.subsLeft(s) === 0) break;
				const best = this.bestVacancySlot(s, minute);
				if (!best) break;
				this.substitute(s, best.index, outId, best.id, minute, "ai");
			}
			return;
		}
		if (change.kind === "tactic") {
			if (change.formation !== s.tactic.formation) {
				const onPitch = s.slots.flatMap((x) => {
					const p =
						x.playerId === null ? undefined : this.players.get(x.playerId);
					return p ? [p] : [];
				});
				s.slots = bestElevenFor(onPitch, change.formation).map((x) => ({
					role: x.role,
					playerId: x.player?.playerId ?? null,
				}));
			}
			s.tactic = { formation: change.formation, style: change.style };
			s.shift = tacticShift(s.tactic);
			s.pitch = null;
			this.push({
				minute,
				side,
				kind: "tactic",
				playerId: null,
				formation: change.formation,
				style: change.style,
			});
			return;
		}
		let index = s.slots.findIndex((x) => x.playerId === change.out);
		if (index < 0) {
			// Replacing an injured player: the empty slot that suits the incoming player best.
			const incoming = this.players.get(change.in);
			let best = -1;
			for (const [i, slot] of s.slots.entries()) {
				if (slot.playerId !== null || !incoming) continue;
				const v = effectiveSlotOverall({ role: slot.role, player: incoming });
				const bestSlot = s.slots[best];
				if (
					best < 0 ||
					!bestSlot ||
					v > effectiveSlotOverall({ role: bestSlot.role, player: incoming })
				) {
					best = i;
				}
			}
			index = best;
		}
		if (index < 0) return;
		this.substitute(s, index, change.out, change.in, minute, change.by);
	}

	/** Empty slot and bench player with the best value in it (ties: first slot, bench order). */
	bestVacancySlot(
		s: SideState,
		minute: number,
	): { index: number; id: number } | null {
		let best: { index: number; id: number; value: number } | null = null;
		for (const [index, slot] of s.slots.entries()) {
			if (slot.playerId !== null) continue;
			const b = this.bestFor(s, slot.role, minute);
			if (b && (!best || b.value > best.value)) best = { index, ...b };
		}
		return best && { index: best.index, id: best.id };
	}

	/**
	 * The shootout of a tie still level at the end (120', or 90' without extra time), one event per
	 * kick, all at the last minute of the match.
	 */
	private penalties() {
		const takers = (s: SideState) =>
			s.slots.flatMap((slot) => {
				const p =
					slot.playerId === null ? undefined : this.players.get(slot.playerId);
				return p
					? [{ playerId: p.playerId, penalties: p.values.penalties }]
					: [];
			});
		const keeper = (s: SideState) => {
			const id = s.slots.find((slot) => slot.role === "GK")?.playerId;
			const p = id === null || id === undefined ? null : this.players.get(id);
			return p ? { penaltySaving: p.values.penaltySaving } : null;
		};
		const shootout = penaltyShootout(
			streamOf(this.seed, STREAM_PENS),
			takers(this.home),
			takers(this.away),
			keeper(this.home),
			keeper(this.away),
		);
		const running = { home: 0, away: 0 };
		for (const kick of shootout.kicks) {
			if (kick.scored) running[kick.side]++;
			this.push({
				minute: this.end,
				side: kick.side,
				kind: "penalty",
				playerId: kick.playerId,
				scored: kick.scored,
				penalties: { ...running },
			});
		}
		this.shootout = shootout;
		this.push({
			minute: this.end,
			side: shootout.home > shootout.away ? "home" : "away",
			kind: "shootoutEnd",
			playerId: null,
			penalties: { home: shootout.home, away: shootout.away },
		});
	}

	/**
	 * Ends a knockout match whose tie is still level: Knockout.tieBreak, or nothing when decided or
	 * when this match does not decide it (a first leg).
	 */
	private breakTie(knockout: Knockout) {
		if (knockout.decides === false) return;
		if (!isLevel(knockout, this.score)) return;
		if (knockout.tieBreak === "home") {
			this.push({
				minute: this.end,
				side: "home",
				kind: "tieDecided",
				playerId: null,
			});
			return;
		}
		this.penalties();
	}

	private marker(kind: LiveEventKind) {
		this.push({ minute: this.minute, side: null, kind, playerId: null });
	}

	/**
	 * Replays minutes 1..upto (never past the end of the match); changes are applied at the end of
	 * their minute (0 = before kickoff). The end is fixed by the score of minute 90, which later
	 * changes cannot alter, so partial and full replays agree on it.
	 */
	run(changes: LiveChange[], upto: number) {
		const byMinute = (m: number) => changes.filter((c) => c.minute === m);
		for (const c of byMinute(0)) this.apply(c, 0);
		for (let m = 1; m <= Math.min(upto, this.end); m++) {
			this.minute = m;
			this.playMinuteAt(m);
			if (m === FULL_TIME) this.end = endMinuteOf(this.setup, this.score);
			this.playerEventsAt(m);
			for (const c of byMinute(m)) this.apply(c, m);
			this.aiFatigueSubAt(this.home, m);
			this.aiFatigueSubAt(this.away, m);
			if (m === HALF_TIME) this.marker("half-time");
			if (m === FULL_TIME) {
				this.marker(this.end === FULL_TIME ? "full-time" : "extraTimeStart");
				const { knockout } = this.setup;
				// Without extra time a level tie is broken right after the full-time marker.
				if (knockout && !hasExtraTime(this.setup)) this.breakTie(knockout);
			}
			if (m === EXTRA_TIME_HALF) this.marker("extraTimeHalf");
			if (m === EXTRA_TIME_END) {
				this.marker("extraTimeEnd");
				const { knockout } = this.setup;
				if (knockout) this.breakTie(knockout);
			}
		}
	}

	sideView(s: SideState, minute: number, lambda: number): LiveSideView {
		return {
			slots: s.slots.map((slot) => ({
				role: slot.role,
				playerId: slot.playerId,
				value:
					slot.playerId === null
						? 0
						: this.value(slot.playerId, Math.min(minute, this.end)),
				fitness:
					slot.playerId === null
						? 0
						: liveFitness(
								this.fitnessOf(slot.playerId),
								this.playedBy(slot.playerId, Math.min(minute, this.end)),
								this.model.state,
							),
				impulse:
					slot.playerId === null
						? 0
						: this.boost(slot.playerId, Math.min(minute, this.end)) - 1,
			})),
			tactic: s.tactic,
			bench: [...s.bench],
			subsLeft: this.subsLeft(s),
			vacancies: [...s.vacancies],
			lambda,
		};
	}

	matchStats(): LiveResult["stats"] {
		const sums = { home: newCounters(), away: newCounters() };
		const players: Record<number, PlayerMatchStats> = {};
		for (const [playerId, counters] of this.stats) {
			const home = this.clubOf.get(playerId) === this.setup.home.clubId;
			addCounters(home ? sums.home : sums.away, counters);
			players[playerId] = statsOf(counters);
		}
		return { home: statsOf(sums.home), away: statsOf(sums.away), players };
	}

	private result(side: Side): "win" | "draw" | "loss" {
		// A match decided on penalties counts as a draw for the form.
		if (this.shootout) return "draw";
		const own = this.score[side];
		const other = this.score[side === "home" ? "away" : "home"];
		return own > other ? "win" : own === other ? "draw" : "loss";
	}

	/** Ratings at the replayed minute, from the counters and the goals of the timeline. */
	playerRatings(stats: LiveResult["stats"]): LiveResult["ratings"] {
		const finished = this.minute >= this.end;
		const goals: Record<Side, number[]> = { home: [], away: [] };
		for (const e of this.events) {
			if (e.kind === "goal" && e.side) goals[e.side].push(e.minute);
		}
		const ratings: LiveResult["ratings"] = {};
		for (const [playerId, { entry, exit }] of this.logs) {
			const player = this.players.get(playerId);
			const own = stats.players[playerId];
			if (!player || !own) continue;
			const side: Side =
				this.clubOf.get(playerId) === this.setup.home.clubId ? "home" : "away";
			const last = exit ?? this.minute;
			// The goals of a minute come before its cards, injuries and substitutions.
			const conceded = goals[side === "home" ? "away" : "home"].filter(
				(m) => m > entry && m <= last,
			).length;
			ratings[playerId] = matchRating({
				stats: own,
				position: player.position,
				regularMinutes: Math.min(last, FULL_TIME) - entry,
				result: finished ? this.result(side) : null,
				conceded,
			});
		}
		return ratings;
	}

	outcome(
		stats: LiveResult["stats"],
		ratings: LiveResult["ratings"],
	): LiveOutcome {
		const players: LivePlayerOutcome[] = [];
		const played: number[] = [];
		for (const team of [this.setup.home, this.setup.away]) {
			const side: Side = team === this.setup.home ? "home" : "away";
			for (const p of [...team.eleven, ...team.bench]) {
				if (!p) continue;
				const log = this.logs.get(p.playerId);
				if (!log) continue;
				const minutes = (log.exit ?? this.end) - log.entry;
				if (minutes <= 0) continue;
				const before = this.setup.states[p.playerId] ?? freshState();
				const after = applyLiveOutcome(
					before,
					{
						yellow: log.yellow,
						red: log.red,
						injured: log.injured,
						minutes,
						matchEnd: this.end,
						countYellows: this.setup.knockout?.countYellows ?? true,
					},
					this.setup.round,
					this.model.state,
					this.setup.totalRounds ?? 38,
				);
				players.push({
					playerId: p.playerId,
					clubId: team.clubId,
					minutes,
					yellow: log.yellow,
					red: log.red,
					injured: log.injured,
					state: updateForm(after, this.result(side), this.model.state),
					stats: stats.players[p.playerId] ?? statsOf(newCounters()),
					rating: ratings[p.playerId] ?? null,
				});
				played.push(p.playerId);
			}
		}
		return {
			players,
			played,
			extraTime: this.end === EXTRA_TIME_END,
			...(this.shootout
				? {
						penalties: { home: this.shootout.home, away: this.shootout.away },
					}
				: {}),
		};
	}
}

const sortedChanges = (changes: LiveChange[]): LiveChange[] =>
	changes
		.map((c, i) => ({ c, i }))
		.sort((a, b) => a.c.minute - b.c.minute || a.i - b.i)
		.map((x) => x.c);

function replay(
	setup: LiveSetup,
	seed: number,
	changes: LiveChange[],
	upto: number,
	model: LiveModel,
): Replay {
	const r = new Replay(setup, seed, model);
	const minute = Math.max(0, Math.min(lastMinuteOf(setup), Math.floor(upto)));
	r.run(
		sortedChanges(changes).filter((c) => c.minute <= minute),
		minute,
	);
	return r;
}

/**
 * The live match at the end of minute `uptoMinute` (0 = before kickoff, endMinuteOf = full time:
 * 90, or 120 for a knockout match with extra time level after 90'; later minutes are cut to it).
 * Pure: the same setup, seed and changes always give the same timeline, and a change at minute m
 * never alters events up to m (separate rng sub-streams per minute and player).
 */
export function playLive(
	setup: LiveSetup,
	seed: number,
	changes: LiveChange[],
	uptoMinute: number,
	model: LiveModel = LIVE_MODEL,
): LiveResult {
	const r = replay(setup, seed, changes, uptoMinute, model);
	const { minute } = r;
	const lambda = r.lambdas(Math.min(r.end, minute + 1));
	const home = r.sideView(r.home, minute, lambda.home);
	const away = r.sideView(r.away, minute, lambda.away);
	const finished = minute >= r.end;
	const stats = r.matchStats();
	const ratings = r.playerRatings(stats);
	return {
		minute,
		events: r.events,
		score: { ...r.score },
		onPitch: { home: home.slots, away: away.slots },
		subsLeft: { home: home.subsLeft, away: away.subsLeft },
		sides: { home, away },
		finished,
		stats,
		ratings,
		...(finished ? { outcome: r.outcome(stats, ratings) } : {}),
	};
}

/**
 * Validates a change of the user's side at the current server minute (= change.minute, 0..89,
 * or ..119 in a match that went to extra time; not before the last change). Errors are codes with
 * params; the UI translates them.
 */
export function validateChange(
	setup: LiveSetup,
	seed: number,
	changes: LiveChange[],
	change: LiveChange,
	model: LiveModel = LIVE_MODEL,
): { ok: true } | { ok: false; error: LiveChangeError } {
	// A knockout match may end at 90 too: check() rejects that after the replay.
	if (
		!Number.isInteger(change.minute) ||
		change.minute < 0 ||
		change.minute >= lastMinuteOf(setup)
	) {
		return { ok: false, error: { code: "matchOver" } };
	}
	const last = changes.reduce((m, c) => Math.max(m, c.minute), 0);
	if (change.minute < last) {
		return { ok: false, error: { code: "changeNotCurrentMinute" } };
	}
	const r = replay(setup, seed, changes, change.minute, model);
	const error = r.check(change, change.minute);
	return error === null ? { ok: true } : { ok: false, error };
}

/**
 * Adds explicit AI substitutions (by: "ai", dated at the injury minute) for injured players of
 * the user's side whose slot is still empty and whose injury minute is before `toMinute`; the
 * caller stores the returned list (plan-review F12). Returns `changes` unchanged when none apply.
 */
export function injuryAutoSubs(
	setup: LiveSetup,
	seed: number,
	changes: LiveChange[],
	toMinute: number,
	model: LiveModel = LIVE_MODEL,
): LiveChange[] {
	const side = setup.userSide;
	if (side === null) return changes;
	let current = sortedChanges(changes);
	const skipped = new Set<number>();
	for (let guard = 0; guard < 2 * model.maxSubs + 2; guard++) {
		const r = replay(setup, seed, current, toMinute, model);
		// The end of the match depends on the changes before minute 90, so on the subs added here.
		const to = Math.min(r.end, toMinute);
		const injuries = r.events.filter(
			(e) =>
				e.kind === "injury" &&
				e.side === side &&
				e.minute < to &&
				e.playerId !== null &&
				!skipped.has(e.playerId),
		);
		let added = false;
		for (const injury of injuries) {
			const id = injury.playerId;
			if (id === null) continue;
			const at = replay(setup, seed, current, injury.minute, model);
			const s = side === "home" ? at.home : at.away;
			if (!s.vacancies.includes(id)) {
				skipped.add(id);
				continue;
			}
			const best =
				at.subsLeft(s) > 0 ? bestForVacancy(at, s, injury.minute) : null;
			if (!best) {
				skipped.add(id);
				continue;
			}
			const change: LiveChange = {
				minute: injury.minute,
				by: "ai",
				kind: "sub",
				out: id,
				in: best,
			};
			current = sortedChanges([...current, change]);
			added = true;
			break;
		}
		if (!added) break;
	}
	return current.length === changes.length ? changes : current;
}

function bestForVacancy(
	r: Replay,
	s: SideState,
	minute: number,
): number | null {
	return r.bestVacancySlot(s, minute)?.id ?? null;
}
