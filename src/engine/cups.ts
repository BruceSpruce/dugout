// The rules of every cup of the career (S-16), keyed by its competition id: rounds, the tiers of
// the clubs that play it, entrants, draw and match kind. The game (src/server/game/cup.ts) adds the
// competition name, the match model and its rng streams; the coach market report plays the cups
// with its own streams.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { CareerCountry } from "./career-leagues";
import {
	COPA_DEL_REY_ROUNDS,
	copaDraw,
	copaEntrants,
	copaIsSeeded,
	copaLegOf,
	copaMatchKind,
	copaRoundSize,
} from "./copa-del-rey";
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
import {
	CALENDAR,
	COPA_DEL_REY_ID,
	CUP_COUNTRY,
	type CupId,
	type CupRound,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
} from "./world-calendar";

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
	 * every round, so rounds agree on what they draw from it). The Copa del Rey needs `clubsByTier`
	 * without the reserve teams and each tier ordered from the best club (copaEntrants); the other
	 * cups take the clubs of a tier in any order. Never called for a second leg (legOf).
	 */
	entrants(
		round: number,
		clubsByTier: ReadonlyMap<number, readonly number[]>,
		winnersOfPrevious: readonly number[],
		rng: Rng,
	): number[];
	/**
	 * Pairs of round `round` (first club at home); `rng` = the round's draw stream. Never called for a
	 * second leg: its pairs are secondLegPairs of the round before.
	 */
	draw(
		round: number,
		clubs: readonly number[],
		tierOf: (clubId: number) => number,
		rng: Rng,
	): CupPair[];
	/** Knockout rules of round `round` (of a second leg without the goals of the first one). */
	kind(round: number): Knockout;
	/**
	 * Whether round `round` is drawn from a seeded and an unseeded pot (one club of each per pair, the
	 * seeded one from the higher league); the others are an open draw.
	 */
	isSeeded(round: number): boolean;
	/** The leg of a two-legged tie played in round `round`; null = a single match. */
	legOf(round: number): 1 | 2 | null;
};

/** The pairs of a second leg: those of the first one (round before) with the home side swapped. */
export const secondLegPairs = (previous: readonly CupPair[]): CupPair[] =>
	previous.map(({ home, away }) => ({ home: away, away: home }));

const singleMatches = () => null;

/** League Cup (league-cup.ts): tiers 1-4, seeded draws in rounds 1-2. */
const LEAGUE_CUP_RULES: CupRules = {
	id: LEAGUE_CUP_ID,
	country: CUP_COUNTRY[LEAGUE_CUP_ID],
	rounds: LEAGUE_CUP_ROUNDS,
	tiers: [1, 2, 3, 4],
	roundSize: cupRoundSize,
	entrants: cupEntrants,
	draw: cupRoundDraw,
	kind: cupMatchKind,
	isSeeded: (round) => round <= CUP_SEEDED_ROUNDS,
	legOf: singleMatches,
};

/** FA Cup (fa-cup.ts): tiers 1-4 and the pool, open draw every round. */
const FA_CUP_RULES: CupRules = {
	id: FA_CUP_ID,
	country: CUP_COUNTRY[FA_CUP_ID],
	rounds: FA_CUP_ROUNDS,
	tiers: [1, 2, 3, 4, 5],
	roundSize: faCupRoundSize,
	entrants: faCupEntrants,
	draw: (_round, clubs, _tierOf, rng) => faCupDraw(clubs, rng),
	kind: faCupMatchKind,
	isSeeded: () => false,
	legOf: singleMatches,
};

/** Copa del Rey (copa-del-rey.ts): first teams of tiers 1-4, seeded draws in rounds 2-5, two-legged semi-final. */
const COPA_DEL_REY_RULES: CupRules = {
	id: COPA_DEL_REY_ID,
	country: CUP_COUNTRY[COPA_DEL_REY_ID],
	rounds: COPA_DEL_REY_ROUNDS,
	tiers: [1, 2, 3, 4],
	roundSize: copaRoundSize,
	entrants: copaEntrants,
	draw: copaDraw,
	kind: copaMatchKind,
	isSeeded: copaIsSeeded,
	legOf: copaLegOf,
};

/** Rules of every cup by its competition id. */
export const CUP_RULES: Readonly<Record<CupId, CupRules>> = {
	[LEAGUE_CUP_ID]: LEAGUE_CUP_RULES,
	[FA_CUP_ID]: FA_CUP_RULES,
	[COPA_DEL_REY_ID]: COPA_DEL_REY_RULES,
};

/** True for the competition id of a cup of the career. */
export const isCupId = (id: number): id is CupId =>
	Object.hasOwn(CUP_RULES, id);

/**
 * The cup round a user of `country` is shown at `position`: the one of his country, else one of
 * another country; null when none is played there. Only the cups of `inSeason` (those with matches in
 * the season): a career from before the Copa del Rey has none until its next season.
 */
export function shownCupAt(
	position: number,
	country: string,
	inSeason: ReadonlySet<CupId>,
): CupRound | null {
	const played = CALENDAR.cupsAt(position).filter((r) => inSeason.has(r.cup));
	return (
		played.find((r) => CUP_COUNTRY[r.cup] === country) ?? played[0] ?? null
	);
}
