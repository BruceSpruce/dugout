// One round of the game with the user's match played live: setup of the live match (AI rival),
// background matches played as in the batch season (knockout ones with extra time and penalties),
// and the state after the round.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { PlayerAttributes } from "./attributes";
import { applyRatingOffset } from "./coach-effect";
import {
	aiLiveTeam,
	deriveSeed,
	EXTRA_TIME_END,
	FULL_TIME,
	goalMinutes,
	isLevel,
	type Knockout,
	LIVE_MODEL,
	type LiveModel,
	type LiveSetup,
	type LiveTeam,
	type Side,
	scorerWeight,
} from "./live-match";
import {
	extraTimeModel,
	type MatchModel,
	neutralModel,
	type Ratings,
	simulateMatchRatings,
} from "./match";
import { penaltyShootout } from "./penalties";
import {
	type MatchEvents,
	type PlayerState,
	type RedCard,
	updateForm,
} from "./player-state";
import { createRng, type Rng } from "./rng";
import {
	afterClubMatch,
	pickBestEleven,
	prepareClubRound,
	type SeasonFixture,
} from "./season";
import { DEFAULT_TACTIC, FORMATIONS, type Tactic } from "./tactics";

/** The user's lineup by player id: eleven in slot order of the formation (null = empty slot) and bench. */
export type OwnLineup = {
	tactic: Tactic;
	eleven: (number | null)[];
	bench: number[];
};

export type RoundOptions = {
	/** Tactic per AI club id; missing = DEFAULT_TACTIC. The user's club ignores it. */
	tactics?: Map<number, Tactic>;
	/** Rounds in the season (yellow-card ban cutoffs); default 38. */
	totalRounds?: number;
	/**
	 * Shift of attack and defense per club id (coach effect, coachRatingOffset), in background
	 * matches and both sides of the user's match (written to the live setup); missing = 0.
	 */
	ratingOffsets?: Map<number, number>;
};

/**
 * A fixture of the round. In a world step the fixtures of several leagues play together: each one
 * carries its league's match model and rounds (missing = the call's `model.match` and
 * `options.totalRounds`); `round` is the fixture's own league round. A knockout fixture carries
 * `knockout` (and `fixtureId`, which keys the draws of its extra time and penalties).
 */
export type RoundFixture = SeasonFixture & {
	model?: MatchModel;
	totalRounds?: number;
	fixtureId?: number;
	knockout?: Knockout;
};

/** A player of an eleven in a background match: on the pitch from the first minute. */
export type Appearance = {
	playerId: number;
	/**
	 * 90, or 120 after extra time; with a red card or an injury in this match, the minute he left
	 * (1..90 or 1..120). Nobody replaces him, so a side may total less than 11 full matches.
	 */
	minutes: number;
	yellow: boolean;
	red: RedCard;
	/** Injury length in matches, 0 = none. */
	injured: number;
};

export type BackgroundMatch<F extends SeasonFixture = SeasonFixture> = {
	fixture: F;
	/** Goals after 90 or 120 minutes (without the shootout). */
	homeGoals: number;
	awayGoals: number;
	extraTime: boolean;
	/** Shootout score; missing = no shootout. */
	penalties?: { home: number; away: number };
	/** Ratings of both elevens at kickoff (before the match, coach effect included; for the coach points). */
	ratings: { home: Ratings; away: Ratings };
	/** Both elevens in lineup order (empty slots dropped) with their cards and injuries. */
	appearances: { home: Appearance[]; away: Appearance[] };
	/** Goal minutes for the live ticker, sorted; scorer from the side's eleven (null = empty eleven). */
	goals: { minute: number; side: Side; playerId: number | null }[];
};

/** Key of the scorer sub-stream of the live seed (kept apart from the live match streams). */
const SCORERS_KEY = 0x5c0e;
/** Key of the extra time and penalties sub-stream of a background knockout match. */
const KO_KEY = 0x40c0;
/** Key of the sub-streams (one per player) of the minutes a background match is left early. */
const EXIT_KEY = 0xe817;

/** Scorer from the eleven in slot order, weighted like the live match (scorerWeight). */
function pickScorer(
	picked: (PlayerAttributes | null)[],
	tactic: Tactic,
	w: number,
): number | null {
	const roles = FORMATIONS[tactic.formation];
	const weighted: [number, number][] = [];
	let total = 0;
	picked.forEach((p, i) => {
		const role = roles[i];
		if (!p || !role) return;
		const weight = scorerWeight(p.attack, role);
		if (weight <= 0) return;
		weighted.push([p.playerId, weight]);
		total += weight;
	});
	if (total <= 0) return picked.find((p) => p !== null)?.playerId ?? null;
	let pick = w * total;
	for (const [id, weight] of weighted) {
		if (pick < weight) return id;
		pick -= weight;
	}
	return weighted[weighted.length - 1]?.[0] ?? null;
}

export type PreparedRound<F extends SeasonFixture = SeasonFixture> = {
	round: number;
	/** The user's fixture. */
	fixture: F;
	setup: LiveSetup;
	/** Seed of the live match. */
	seed: number;
	background: BackgroundMatch<F>[];
	/**
	 * State per player of every club that plays the round: background clubs after their match
	 * (whole squad, as in the batch), both clubs of the user's match after beforeRound only (whole
	 * squad; the live outcome then overrides those who played).
	 */
	states: Map<number, PlayerState>;
};

/** Eleven in slot order and tactic of both sides of a background match (for scorers). */
type Elevens = {
	home: { picked: (PlayerAttributes | null)[]; tactic: Tactic };
	away: { picked: (PlayerAttributes | null)[]; tactic: Tactic };
};

/** What the extra time of a background knockout match needs, taken at its 90 minutes. */
type KnockoutPlay = {
	knockout: Knockout;
	/** Key of the match in the KO sub-stream. */
	key: number;
	/** Match model of the 90 minutes (neutral pitch applied). */
	model: MatchModel;
	/** Form of both lineups before the match, home first. */
	formBefore: { home: [number, number][]; away: [number, number][] };
};

/** Appearances of a lineup from its match events (afterClubMatch returns them in lineup order). */
function appearancesOf(
	lineup: PlayerAttributes[],
	events: MatchEvents[],
): Appearance[] {
	return events.flatMap((e, i) => {
		const p = lineup[i];
		if (!p) return [];
		return [
			{
				playerId: p.playerId,
				minutes: FULL_TIME,
				yellow: e.yellow,
				red: e.red,
				injured: e.injured,
			},
		];
	});
}

/**
 * One background match exactly like a batch round (prepareClubRound -> simulateMatchRatings ->
 * afterClubMatch home then away) on the fixture's own round, match model and rounds; `next` is
 * updated in place.
 */
function playBackground<F extends RoundFixture>(
	f: F,
	squads: Map<number, PlayerAttributes[]>,
	next: Map<number, PlayerState>,
	originals: Map<number, PlayerAttributes>,
	rng: Rng,
	model: LiveModel,
	tacticOf: (clubId: number) => Tactic,
	defaultTotalRounds: number,
	offsetOf: (clubId: number) => number,
): {
	match: BackgroundMatch<F>;
	elevens: Elevens;
	knockout: KnockoutPlay | null;
} {
	const totalRounds = f.totalRounds ?? defaultTotalRounds;
	const sides = [f.homeClubId, f.awayClubId].map((clubId) => {
		const squad = squads.get(clubId) ?? [];
		for (const p of squad) originals.set(p.playerId, p);
		return prepareClubRound(
			squad,
			next,
			f.round,
			tacticOf(clubId),
			pickBestEleven,
			model.state,
		);
	});
	const [rawHome, rawAway] = sides as [
		ReturnType<typeof prepareClubRound>,
		ReturnType<typeof prepareClubRound>,
	];
	// Coach effect: kickoff ratings shifted for the 90 minutes, the extra time and the coach points.
	const home = {
		...rawHome,
		ratings: applyRatingOffset(rawHome.ratings, offsetOf(f.homeClubId)),
	};
	const away = {
		...rawAway,
		ratings: applyRatingOffset(rawAway.ratings, offsetOf(f.awayClubId)),
	};
	const base = f.model ?? model.match;
	const matchModel = f.knockout?.neutral ? neutralModel(base) : base;
	const { homeGoals, awayGoals } = simulateMatchRatings(
		home.ratings,
		away.ratings,
		rng,
		matchModel,
	);
	const formOf = (lineup: PlayerAttributes[]) =>
		lineup.map((p): [number, number] => [
			p.playerId,
			next.get(p.playerId)?.form ?? 0,
		]);
	const knockout: KnockoutPlay | null = f.knockout
		? {
				knockout: f.knockout,
				// A club plays once per step, so its id also identifies the match.
				key: f.fixtureId ?? f.homeClubId,
				model: matchModel,
				formBefore: {
					home: formOf(home.lineup),
					away: formOf(away.lineup),
				},
			}
		: null;
	const homeEvents = afterClubMatch(
		home.lineup,
		originals,
		next,
		f.round,
		homeGoals,
		awayGoals,
		rng,
		model.state,
		totalRounds,
	);
	const awayEvents = afterClubMatch(
		away.lineup,
		originals,
		next,
		f.round,
		awayGoals,
		homeGoals,
		rng,
		model.state,
		totalRounds,
	);
	return {
		match: {
			fixture: f,
			homeGoals,
			awayGoals,
			extraTime: false,
			ratings: { home: home.ratings, away: away.ratings },
			appearances: {
				home: appearancesOf(home.lineup, homeEvents),
				away: appearancesOf(away.lineup, awayEvents),
			},
			goals: [],
		},
		elevens: {
			home: { picked: home.picked, tactic: tacticOf(f.homeClubId) },
			away: { picked: away.picked, tactic: tacticOf(f.awayClubId) },
		},
		knockout,
	};
}

/** Shootout takers and keeper of an eleven in slot order. */
function shootoutSide(side: Elevens["home"]) {
	const keeper = FORMATIONS[side.tactic.formation].indexOf("GK");
	const gk = side.picked[keeper];
	return {
		takers: side.picked
			.filter((p) => p !== null)
			.map((p) => ({ playerId: p.playerId, penalties: p.values.penalties })),
		keeper: gk ? { penaltySaving: gk.values.penaltySaving } : null,
	};
}

/**
 * Extra time and penalties of a background knockout match level after 90 minutes (on aggregate),
 * all drawn from the match's own sub-stream of `seed`: goals of the model x 30/90 on the kickoff
 * ratings with minutes in (90, 120] and scorers, then the shootout if still level. Updates `match`
 * (its appearances to 120 minutes; shortenMinutes cuts those of players who left early) and sets
 * the form of both lineups from the final result (a shootout counts as a draw).
 */
function playExtraTime<F extends SeasonFixture>(
	match: BackgroundMatch<F>,
	elevens: Elevens,
	play: KnockoutPlay,
	seed: number,
	states: Map<number, PlayerState>,
	model: LiveModel,
): void {
	const score = () => ({ home: match.homeGoals, away: match.awayGoals });
	if (!isLevel(play.knockout, score())) return;
	const rng = createRng(deriveSeed(seed, KO_KEY, play.key));
	const extra = simulateMatchRatings(
		match.ratings.home,
		match.ratings.away,
		rng,
		extraTimeModel(play.model),
	);
	match.extraTime = true;
	for (const a of [...match.appearances.home, ...match.appearances.away]) {
		a.minutes = EXTRA_TIME_END;
	}
	match.homeGoals += extra.homeGoals;
	match.awayGoals += extra.awayGoals;
	const goals = goalMinutes(
		extra.homeGoals,
		extra.awayGoals,
		rng,
		FULL_TIME,
		EXTRA_TIME_END,
	);
	for (const g of goals) {
		const eleven = elevens[g.side];
		match.goals.push({
			...g,
			playerId: pickScorer(eleven.picked, eleven.tactic, rng()),
		});
	}
	if (isLevel(play.knockout, score())) {
		const home = shootoutSide(elevens.home);
		const away = shootoutSide(elevens.away);
		const shootout = penaltyShootout(
			rng,
			home.takers,
			away.takers,
			home.keeper,
			away.keeper,
		);
		match.penalties = { home: shootout.home, away: shootout.away };
	}
	for (const side of ["home", "away"] as const) {
		const own = side === "home" ? match.homeGoals : match.awayGoals;
		const other = side === "home" ? match.awayGoals : match.homeGoals;
		const result =
			match.penalties || own === other ? "draw" : own > other ? "win" : "loss";
		for (const [playerId, form] of play.formBefore[side]) {
			const state = states.get(playerId);
			if (!state) continue;
			states.set(playerId, updateForm({ ...state, form }, result, model.state));
		}
	}
}

/**
 * Minute in 1..`end` in which a player with a red card or an injury left the pitch, uniform like in
 * the live match; a second yellow comes after a first one, and of a red card and an injury the
 * earlier counts. `end` for a player with neither.
 */
function exitMinute(a: Appearance, end: number, rng: Rng): number {
	const after = (from: number, to: number) =>
		from + 1 + Math.floor(rng() * (to - from));
	let exit = end;
	if (a.red === "straight") exit = after(0, end);
	if (a.red === "second-yellow") exit = after(after(0, end - 1), end);
	if (a.injured > 0) exit = Math.min(exit, after(0, end));
	return exit;
}

/**
 * Ends the minutes of dismissed and injured players at their exit, once the length of every match
 * is known. Each player draws from his own sub-stream of `seed` (his club plays once per step), so
 * no other draw of the step changes.
 */
function shortenMinutes<F extends SeasonFixture>(
	matches: BackgroundMatch<F>[],
	seed: number,
): void {
	for (const { appearances, extraTime } of matches) {
		const end = extraTime ? EXTRA_TIME_END : FULL_TIME;
		for (const a of [...appearances.home, ...appearances.away]) {
			const rng = createRng(deriveSeed(seed, EXIT_KEY, a.playerId));
			a.minutes = exitMinute(a, end, rng);
		}
	}
}

/**
 * Goal minutes of every background match from `rng`, then a seed, then the scorers from their own
 * sub-stream of that seed (so the scorers do not change `rng`). Returns the seed.
 */
function drawGoals<F extends SeasonFixture>(
	background: BackgroundMatch<F>[],
	elevens: Elevens[],
	rng: Rng,
): number {
	const minutes = background.map((b) =>
		goalMinutes(b.homeGoals, b.awayGoals, rng),
	);
	const seed = Math.floor(rng() * 2 ** 31);
	background.forEach((b, i) => {
		const sides = elevens[i];
		const scorers = createRng(deriveSeed(seed, SCORERS_KEY, i));
		b.goals = (minutes[i] ?? []).map((g) => {
			const eleven = sides?.[g.side];
			return {
				...g,
				playerId: eleven
					? pickScorer(eleven.picked, eleven.tactic, scorers())
					: null,
			};
		});
	});
	return seed;
}

/**
 * Prepares a round: `beforeRound` for every squad player of a playing club, the user's eleven and
 * bench from available players (throws on an unavailable or unknown player; the caller validates
 * first), the rival as AI (best eleven for its tactic, bench of 9). Background fixtures run in
 * input order exactly like a batch round (prepareClubRound -> simulateMatchRatings -> afterClubMatch
 * home then away), each on its own round, match model and rounds (RoundFixture; missing =
 * `model.match` / `options.totalRounds`); goal minutes and the live seed are drawn from `rng`
 * afterwards. AI clubs play `options.tactics.get(clubId)` (missing = DEFAULT_TACTIC); the user's
 * club plays its own lineup. `options.totalRounds` (default 38) scales the yellow-card ban cutoffs;
 * the user's fixture's `totalRounds` (else `options.totalRounds`) goes to the live setup.
 */
export function prepareRound<F extends RoundFixture>(
	squads: Map<number, PlayerAttributes[]>,
	states: Map<number, PlayerState>,
	fixtures: F[],
	ownClubId: number,
	ownLineup: OwnLineup | null,
	rng: Rng,
	model: LiveModel = LIVE_MODEL,
	options: RoundOptions = {},
): PreparedRound<F> {
	const tacticOf = (clubId: number): Tactic =>
		options.tactics?.get(clubId) ?? DEFAULT_TACTIC;
	const offsetOf = (clubId: number): number =>
		options.ratingOffsets?.get(clubId) ?? 0;
	const totalRounds = options.totalRounds ?? 38;
	const own = fixtures.find(
		(f) => f.homeClubId === ownClubId || f.awayClubId === ownClubId,
	);
	if (!own) {
		throw new Error(`prepareRound: club ${ownClubId} has no fixture`);
	}
	const round = own.round;
	const ownTotalRounds = own.totalRounds ?? options.totalRounds;
	const next = new Map(states);
	const originals = new Map<number, PlayerAttributes>();
	const background: BackgroundMatch<F>[] = [];
	const elevens: Elevens[] = [];
	const knockouts: (KnockoutPlay | null)[] = [];
	let setup: LiveSetup | null = null;

	for (const f of fixtures) {
		if (f === own) {
			const teams = [f.homeClubId, f.awayClubId].map((clubId) => {
				const club = prepareClubRound(
					squads.get(clubId) ?? [],
					next,
					round,
					DEFAULT_TACTIC,
					() => [],
					model.state,
				);
				const team =
					clubId === ownClubId && ownLineup
						? userTeam(clubId, club.available, ownLineup)
						: aiLiveTeam(
								clubId,
								club.available,
								tacticOf(clubId),
								model.benchSize,
							);
				const offset = offsetOf(clubId);
				return offset !== 0 ? { ...team, ratingOffset: offset } : team;
			});
			const [home, away] = teams as [LiveTeam, LiveTeam];
			const pre: Record<number, PlayerState> = {};
			for (const p of [
				...home.eleven,
				...home.bench,
				...away.eleven,
				...away.bench,
			]) {
				if (!p) continue;
				const s = next.get(p.playerId);
				if (s) pre[p.playerId] = s;
			}
			setup = {
				round,
				userSide: f.homeClubId === ownClubId ? "home" : "away",
				home,
				away,
				states: pre,
				...(ownTotalRounds !== undefined
					? { totalRounds: ownTotalRounds }
					: {}),
				...(own.knockout ? { knockout: own.knockout } : {}),
			};
			continue;
		}
		const played = playBackground(
			f,
			squads,
			next,
			originals,
			rng,
			model,
			tacticOf,
			totalRounds,
			offsetOf,
		);
		background.push(played.match);
		elevens.push(played.elevens);
		knockouts.push(played.knockout);
	}
	// Scorers come from their own sub-stream after `seed`: `rng` is consumed exactly as before
	// scorers were stored, so results, states and the live seed do not change.
	const seed = drawGoals(background, elevens, rng);
	playKnockouts(background, elevens, knockouts, seed, next, model);
	shortenMinutes(background, seed);
	if (!setup) throw new Error("prepareRound: own fixture not prepared");
	return { round, fixture: own, setup, seed, background, states: next };
}

/**
 * A world step without the user's match: every fixture as a background match of prepareRound
 * (own round, match model and rounds per fixture; goal minutes, then a seed for the scorers, from
 * `rng`). Returns the state of every squad player of the clubs that played (whole squads, input
 * map not mutated) and the matches in input order.
 */
export function simulateBackgroundStep<F extends RoundFixture>(
	squads: Map<number, PlayerAttributes[]>,
	states: Map<number, PlayerState>,
	fixtures: F[],
	rng: Rng,
	model: LiveModel = LIVE_MODEL,
	options: RoundOptions = {},
): { states: Map<number, PlayerState>; matches: BackgroundMatch<F>[] } {
	const tacticOf = (clubId: number): Tactic =>
		options.tactics?.get(clubId) ?? DEFAULT_TACTIC;
	const offsetOf = (clubId: number): number =>
		options.ratingOffsets?.get(clubId) ?? 0;
	const totalRounds = options.totalRounds ?? 38;
	const next = new Map(states);
	const originals = new Map<number, PlayerAttributes>();
	const matches: BackgroundMatch<F>[] = [];
	const elevens: Elevens[] = [];
	const knockouts: (KnockoutPlay | null)[] = [];
	for (const f of fixtures) {
		const played = playBackground(
			f,
			squads,
			next,
			originals,
			rng,
			model,
			tacticOf,
			totalRounds,
			offsetOf,
		);
		matches.push(played.match);
		elevens.push(played.elevens);
		knockouts.push(played.knockout);
	}
	const seed = drawGoals(matches, elevens, rng);
	playKnockouts(matches, elevens, knockouts, seed, next, model);
	shortenMinutes(matches, seed);
	return { states: next, matches };
}

/** playExtraTime for the knockout matches of a step, after the draws from the step's `rng`. */
function playKnockouts<F extends SeasonFixture>(
	matches: BackgroundMatch<F>[],
	elevens: Elevens[],
	knockouts: (KnockoutPlay | null)[],
	seed: number,
	states: Map<number, PlayerState>,
	model: LiveModel,
): void {
	matches.forEach((match, i) => {
		const sides = elevens[i];
		const play = knockouts[i];
		if (sides && play) {
			playExtraTime(match, sides, play, seed, states, model);
		}
	});
}

function userTeam(
	clubId: number,
	available: PlayerAttributes[],
	lineup: OwnLineup,
): LiveTeam {
	const byId = new Map(available.map((p) => [p.playerId, p]));
	const pick = (id: number): PlayerAttributes => {
		const p = byId.get(id);
		if (!p) {
			throw new Error(`prepareRound: player ${id} is not available`);
		}
		return p;
	};
	const slots = FORMATIONS[lineup.tactic.formation].length;
	const eleven = Array.from({ length: slots }, (_, i) => {
		const id = lineup.eleven[i];
		return id === null || id === undefined ? null : pick(id);
	});
	return {
		clubId,
		tactic: lineup.tactic,
		eleven,
		bench: lineup.bench.map(pick),
	};
}
