// One round of the game with the user's match played live: setup of the live match (AI rival),
// background matches played by the event engine like the batch season (knockout ones with extra
// time and penalties), and the state after the round.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { PlayerAttributes } from "./attributes";
import { applyRatingOffset } from "./coach-effect";
import {
	aiLiveTeam,
	type Knockout,
	LIVE_MODEL,
	type LiveModel,
	type LiveSetup,
	type LiveTeam,
	type Side,
} from "./live-match";
import type { MatchModel, Ratings } from "./match";
import type { PlayerMatchStats } from "./match-events";
import type { PlayerState, RedCard } from "./player-state";
import type { Rng } from "./rng";
import {
	type EventsSide,
	pickBestEleven,
	playEventsMatch,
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
 * `knockout` (extra time and penalties, or its `tieBreak`, when level); `fixtureId` identifies it for the caller.
 */
export type RoundFixture = SeasonFixture & {
	model?: MatchModel;
	totalRounds?: number;
	fixtureId?: number;
	knockout?: Knockout;
};

/** A player who was on the pitch in a match (the user's or a background one). */
export type Appearance = {
	playerId: number;
	/**
	 * Minutes on the pitch: 90, or 120 after extra time, for a player who started and finished;
	 * fewer after a substitution, a red card or an injury, and for a substitute.
	 */
	minutes: number;
	yellow: boolean;
	red: RedCard;
	/** Injury length in matches, 0 = none. */
	injured: number;
};

/** An appearance in a background match, with the player's match statistics. */
export type BackgroundAppearance = Appearance & { stats: PlayerMatchStats };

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
	/**
	 * Every player who was on the pitch, the eleven in lineup order (empty slots dropped), then the
	 * substitutes in bench order, with cards, injury and statistics.
	 */
	appearances: { home: BackgroundAppearance[]; away: BackgroundAppearance[] };
	/** Match rating of every player who was on the pitch (null below 10 minutes of the 90). */
	playerRatings: Record<number, number | null>;
	/** Goals in order of the match; scorer and assistant were on the pitch for the scoring side. */
	goals: {
		minute: number;
		side: Side;
		playerId: number | null;
		/** null = no assist. */
		assistPlayerId: number | null;
		/** From an in-match penalty (not the shootout). */
		penalty: boolean;
	}[];
};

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

type BackgroundSide = EventsSide & { ratings: Ratings };

/**
 * One background match exactly like a match of the batch season (prepareClubRound home and away
 * -> playEventsMatch, one rng() per match) on the fixture's own round, match model, rounds and
 * knockout; the players who played take their state from the match, written to `next`.
 */
function playBackground<F extends RoundFixture>(
	f: F,
	squads: Map<number, PlayerAttributes[]>,
	next: Map<number, PlayerState>,
	rng: Rng,
	model: LiveModel,
	tacticOf: (clubId: number) => Tactic,
	defaultTotalRounds: number,
	offsetOf: (clubId: number) => number,
): BackgroundMatch<F> {
	const [home, away] = [f.homeClubId, f.awayClubId].map((clubId) => {
		const tactic = tacticOf(clubId);
		const club = prepareClubRound(
			squads.get(clubId) ?? [],
			next,
			f.round,
			tactic,
			pickBestEleven,
			model.state,
		);
		return {
			clubId,
			tactic,
			picked: club.picked,
			available: club.available,
			ratingOffset: offsetOf(clubId),
			ratings: club.ratings,
		};
	}) as [BackgroundSide, BackgroundSide];
	const { result, outcome } = playEventsMatch(
		{
			round: f.round,
			home,
			away,
			states: next,
			totalRounds: f.totalRounds ?? defaultTotalRounds,
			matchModel: f.model ?? model.match,
			...(f.knockout ? { knockout: f.knockout } : {}),
			model,
		},
		rng,
	);
	const appearances: BackgroundMatch["appearances"] = { home: [], away: [] };
	const playerRatings: BackgroundMatch["playerRatings"] = {};
	for (const p of outcome.players) {
		next.set(p.playerId, p.state);
		playerRatings[p.playerId] = p.rating;
		appearances[p.clubId === f.homeClubId ? "home" : "away"].push({
			playerId: p.playerId,
			minutes: p.minutes,
			yellow: p.yellow,
			red: p.red,
			injured: p.injured,
			stats: p.stats,
		});
	}
	return {
		fixture: f,
		homeGoals: result.score.home,
		awayGoals: result.score.away,
		extraTime: outcome.extraTime,
		...(outcome.penalties ? { penalties: outcome.penalties } : {}),
		// Coach effect: kickoff ratings shifted (as the live setup does), for the coach points.
		ratings: {
			home: applyRatingOffset(home.ratings, home.ratingOffset),
			away: applyRatingOffset(away.ratings, away.ratingOffset),
		},
		appearances,
		playerRatings,
		goals: result.events.flatMap((e) =>
			e.kind === "goal" && e.side
				? [
						{
							minute: e.minute,
							side: e.side,
							playerId: e.playerId,
							assistPlayerId: e.assistPlayerId ?? null,
							penalty: e.penalty === true,
						},
					]
				: [],
		),
	};
}

/**
 * Prepares a round: `beforeRound` for every squad player of a playing club, the user's eleven and
 * bench from available players (throws on an unavailable or unknown player; the caller validates
 * first), the rival as AI (best eleven for its tactic, bench of 9). Background fixtures run in
 * input order exactly like a batch round (prepareClubRound -> playEventsMatch, one rng() per
 * match), each on its own round, match model and rounds (RoundFixture; missing = `model.match` /
 * `options.totalRounds`); the live seed is drawn from `rng` afterwards. AI clubs play `options.tactics.get(clubId)` (missing = DEFAULT_TACTIC); the user's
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
	const background: BackgroundMatch<F>[] = [];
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
		background.push(
			playBackground(
				f,
				squads,
				next,
				rng,
				model,
				tacticOf,
				totalRounds,
				offsetOf,
			),
		);
	}
	const seed = Math.floor(rng() * 2 ** 31);
	if (!setup) throw new Error("prepareRound: own fixture not prepared");
	return { round, fixture: own, setup, seed, background, states: next };
}

/**
 * A world step without the user's match: every fixture as a background match of prepareRound
 * (own round, match model, rounds and knockout per fixture; one rng() per match). Returns the state of every squad player of the clubs that played (whole squads, input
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
	const matches = fixtures.map((f) =>
		playBackground(
			f,
			squads,
			next,
			rng,
			model,
			tacticOf,
			totalRounds,
			offsetOf,
		),
	);
	return { states: next, matches };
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
