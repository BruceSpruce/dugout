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
	COMMUNITY_SHIELD_ROUNDS,
	communityShieldMatchKind,
	communityShieldRoundSize,
	SUPERCOPA_ROUNDS,
	supercopaMatchKind,
	supercopaRoundSize,
} from "./super-cups";
import {
	CALENDAR,
	COMMUNITY_SHIELD_ID,
	COPA_DEL_REY_ID,
	CUP_COUNTRY,
	type CupId,
	type CupRound,
	FA_CUP_ID,
	isSuperCup,
	LEAGUE_CUP_ID,
	SUPERCOPA_ID,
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
	 * cups take the clubs of a tier in any order. Never called for a second leg (legOf) nor for a super
	 * cup, which throws: its pairs come from super-cups.ts.
	 */
	entrants(
		round: number,
		clubsByTier: ReadonlyMap<number, readonly number[]>,
		winnersOfPrevious: readonly number[],
		rng: Rng,
	): number[];
	/**
	 * Pairs of round `round` (first club at home); `rng` = the round's draw stream. Never called for a
	 * second leg (its pairs are secondLegPairs of the round before) nor for a super cup, which throws.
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
	/**
	 * A super cup: its pairs follow from the season before, without a draw or a cupDraw message; it gives
	 * no top scorer points, a defeat is no cup upset of the coach windows, and it is left out of the
	 * furthest runs and of the coach market report. Everything else works as in any cup.
	 */
	superCup: boolean;
	/** Whether round `round` is drawn: not in a super cup, nor a second leg (the pairs of the first one). */
	isDrawn(round: number): boolean;
};

/** The pairs of a second leg: those of the first one (round before) with the home side swapped. */
export const secondLegPairs = (previous: readonly CupPair[]): CupPair[] =>
	previous.map(({ home, away }) => ({ home: away, away: home }));

const singleMatches = () => null;

/** The two rules every cup derives from the others. */
const withDraw = (rules: Omit<CupRules, "superCup" | "isDrawn">): CupRules => {
	const superCup = isSuperCup(rules.id);
	return {
		...rules,
		superCup,
		isDrawn: (round) => !superCup && rules.legOf(round) !== 2,
	};
};

const notDrawn = (): never => {
	throw new Error("cups: a super cup has no entrants and no draw");
};

/** League Cup (league-cup.ts): tiers 1-4, seeded draws in rounds 1-2. */
const LEAGUE_CUP_RULES = withDraw({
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
});

/** FA Cup (fa-cup.ts): tiers 1-4 and the pool, open draw every round. */
const FA_CUP_RULES = withDraw({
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
});

/** Copa del Rey (copa-del-rey.ts): first teams of tiers 1-4, seeded draws in rounds 2-5, two-legged semi-final. */
const COPA_DEL_REY_RULES = withDraw({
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
});

/**
 * Community Shield (super-cups.ts). Tiers 1-5: the cup winner can come from any league, or be there
 * this season.
 */
const COMMUNITY_SHIELD_RULES = withDraw({
	id: COMMUNITY_SHIELD_ID,
	country: CUP_COUNTRY[COMMUNITY_SHIELD_ID],
	rounds: COMMUNITY_SHIELD_ROUNDS,
	tiers: [1, 2, 3, 4, 5],
	roundSize: communityShieldRoundSize,
	entrants: notDrawn,
	draw: notDrawn,
	kind: communityShieldMatchKind,
	isSeeded: () => false,
	legOf: singleMatches,
});

/** Supercopa de España (super-cups.ts); tiers as in the Community Shield. */
const SUPERCOPA_RULES = withDraw({
	id: SUPERCOPA_ID,
	country: CUP_COUNTRY[SUPERCOPA_ID],
	rounds: SUPERCOPA_ROUNDS,
	tiers: [1, 2, 3, 4, 5],
	roundSize: supercopaRoundSize,
	entrants: notDrawn,
	draw: notDrawn,
	kind: supercopaMatchKind,
	isSeeded: () => false,
	legOf: singleMatches,
});

/** Rules of every cup by its competition id. */
export const CUP_RULES: Readonly<Record<CupId, CupRules>> = {
	[LEAGUE_CUP_ID]: LEAGUE_CUP_RULES,
	[FA_CUP_ID]: FA_CUP_RULES,
	[COPA_DEL_REY_ID]: COPA_DEL_REY_RULES,
	[COMMUNITY_SHIELD_ID]: COMMUNITY_SHIELD_RULES,
	[SUPERCOPA_ID]: SUPERCOPA_RULES,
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
