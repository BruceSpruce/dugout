// The rules of every cup of the career (S-16), keyed by its competition id: rounds, the tiers of
// the clubs that play it, entrants, draw and match kind. The game (src/server/game/cup.ts) adds the
// competition name, the match model and its rng streams; the coach market report plays the cups
// with its own streams.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { CareerCountry } from "./career-leagues";
import {
	FA_CUP_ROUNDS,
	faCupDraw,
	faCupEntrants,
	faCupMatchKind,
	faCupRoundSize,
} from "./fa-cup";
import {
	CUP_SEEDED_ROUNDS,
	type CupPair,
	cupEntrants,
	cupMatchKind,
	cupRoundDraw,
	cupRoundSize,
	LEAGUE_CUP_ROUNDS,
} from "./league-cup";
import type { Knockout } from "./live-match";
import type { Rng } from "./rng";
import { type CupId, FA_CUP_ID, LEAGUE_CUP_ID } from "./world-calendar";

/** The rules of a cup. */
export type CupRules = {
	id: CupId;
	/** The country whose clubs play the cup. */
	country: CareerCountry;
	/** Rounds of the cup (the last one is the final). */
	rounds: number;
	/** League tiers whose clubs play the cup (5 = the non-league pool). */
	tiers: readonly number[];
	/** Clubs of round `round` (1..rounds). */
	roundSize(round: number): number;
	/**
	 * Clubs of round `round` from the season's clubs per tier and the winners of the round before;
	 * `rng` is the cup's entrants stream of the season, fresh for every call (the same stream for
	 * every round, so rounds agree on what they draw from it).
	 */
	entrants(
		round: number,
		clubsByTier: ReadonlyMap<number, readonly number[]>,
		winnersOfPrevious: readonly number[],
		rng: Rng,
	): number[];
	/** Pairs of round `round` (first club at home); `rng` = the round's draw stream. */
	draw(
		round: number,
		clubs: readonly number[],
		tierOf: (clubId: number) => number,
		rng: Rng,
	): CupPair[];
	/** Knockout rules of round `round`. */
	kind(round: number): Knockout;
	/**
	 * Rounds 1..seededRounds are drawn from a seeded and an unseeded pot (one club of each per
	 * pair, the seeded one from the higher league); later rounds are an open draw.
	 */
	seededRounds: number;
};

/** League Cup (league-cup.ts): tiers 1-4, seeded draws in rounds 1-2. */
const LEAGUE_CUP_RULES: CupRules = {
	id: LEAGUE_CUP_ID,
	country: "England",
	rounds: LEAGUE_CUP_ROUNDS,
	tiers: [1, 2, 3, 4],
	roundSize: cupRoundSize,
	entrants: cupEntrants,
	draw: cupRoundDraw,
	kind: cupMatchKind,
	seededRounds: CUP_SEEDED_ROUNDS,
};

/** FA Cup (fa-cup.ts): tiers 1-4 and the pool, open draw every round. */
const FA_CUP_RULES: CupRules = {
	id: FA_CUP_ID,
	country: "England",
	rounds: FA_CUP_ROUNDS,
	tiers: [1, 2, 3, 4, 5],
	roundSize: faCupRoundSize,
	entrants: faCupEntrants,
	draw: (_round, clubs, _tierOf, rng) => faCupDraw(clubs, rng),
	kind: faCupMatchKind,
	seededRounds: 0,
};

/** Rules of every cup by its competition id. */
export const CUP_RULES: Readonly<Record<CupId, CupRules>> = {
	[LEAGUE_CUP_ID]: LEAGUE_CUP_RULES,
	[FA_CUP_ID]: FA_CUP_RULES,
};

/** True for the competition id of a cup of the career. */
export const isCupId = (id: number): id is CupId =>
	id === LEAGUE_CUP_ID || id === FA_CUP_ID;
