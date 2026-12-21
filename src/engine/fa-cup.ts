// FA Cup of the career (S-16): the 92 clubs of tiers 1-4 and 32 of the 48 non-league pool clubs
// (tier 5), nine single-match knockout rounds (FA_CUP_ROUNDS): Q (qualifying), R1-R5, QF, SF, F.
// Q: 32 pool clubs, the other 16 drawn to byes (FA_CUP_BYES); R1: tiers 3 and 4, the 16 Q winners
// and the 16 byes (80); R2: the 40 winners; R3: the 20 winners and tiers 1 and 2 (64); then the
// winners, down to the final. Open draw every round, the first club drawn at home; every round
// goes to extra time and penalties; the semi-final and the final are on a neutral pitch. Yellow
// cards of the cup do not count toward league bans.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import { type CupPair, cupDraw, shuffled } from "./league-cup";
import { deriveSeed, type Knockout } from "./live-match";
import { createRng, hashString, type Rng } from "./rng";

/** Rounds of the FA Cup: Q, R1, R2, R3, R4, R5, QF, SF, F. */
export const FA_CUP_ROUNDS = 9;

/** Clubs per tier the FA Cup expects (PL, Championship, League One, League Two, the pool). */
export const FA_CUP_TIER_SIZES = { 1: 20, 2: 24, 3: 24, 4: 24, 5: 48 } as const;

/** Pool clubs drawn to a bye in the qualifying round; they enter in round 1. */
export const FA_CUP_BYES = 16;

/** Clubs of each round (round 1 = Q .. round 9 = F). */
const ROUND_SIZES = [32, 80, 40, 64, 32, 16, 8, 4, 2] as const;

/** Round (1-based) in which tiers 3 and 4 enter (R1). */
const LOWER_LEAGUES_ROUND = 2;
/** Round (1-based) in which tiers 1 and 2 enter (R3). */
const UPPER_LEAGUES_ROUND = 4;

/** Number of clubs in FA Cup round `round` (1..FA_CUP_ROUNDS): 32, 80, 40, 64, 32, 16, 8, 4, 2. */
export function faCupRoundSize(round: number): number {
	const size = Number.isInteger(round) ? ROUND_SIZES[round - 1] : undefined;
	if (size === undefined) {
		throw new Error(`fa-cup: round ${round} outside 1..${FA_CUP_ROUNDS}`);
	}
	return size;
}

const tierOf = (
	clubsByTier: ReadonlyMap<number, readonly number[]>,
	tier: keyof typeof FA_CUP_TIER_SIZES,
): number[] => {
	const clubs = [...(clubsByTier.get(tier) ?? [])].sort((a, b) => a - b);
	if (
		clubs.length !== FA_CUP_TIER_SIZES[tier] ||
		new Set(clubs).size !== clubs.length
	) {
		throw new Error(
			`fa-cup: tier ${tier} has ${clubs.length} clubs, expected ${FA_CUP_TIER_SIZES[tier]} distinct`,
		);
	}
	return clubs;
};

const checkedWinners = (winners: readonly number[], count: number) => {
	if (winners.length !== count || new Set(winners).size !== winners.length) {
		throw new Error(
			`fa-cup: ${winners.length} winners, expected ${count} distinct`,
		);
	}
	return [...winners];
};

/**
 * Clubs of FA Cup round `round`, in a fixed order (the draw shuffles them). `clubsByTier` = the
 * season's league clubs per tier (1..5; throws unless 20/24/24/24/48 distinct clubs).
 * `winnersOfPrevious` = winners of round `round - 1` (ignored in round 1). `rng` draws the
 * FA_CUP_BYES pool clubs to byes from the pool sorted by id: rounds 1 and 2 must get the same,
 * fresh stream (faCupRng of round 0), so that round 2 adds exactly the byes (ignored from
 * round 3). Throws when the winners do not fit the round.
 */
export function faCupEntrants(
	round: number,
	clubsByTier: ReadonlyMap<number, readonly number[]>,
	winnersOfPrevious: readonly number[],
	rng: Rng,
): number[] {
	const size = faCupRoundSize(round);
	const [tier1, tier2, tier3, tier4, pool] = ([1, 2, 3, 4, 5] as const).map(
		(t) => tierOf(clubsByTier, t),
	) as [number[], number[], number[], number[], number[]];
	if (round <= LOWER_LEAGUES_ROUND) {
		const byes = shuffled(pool, rng)
			.slice(0, FA_CUP_BYES)
			.sort((a, b) => a - b);
		const bye = new Set(byes);
		const qualifying = pool.filter((c) => !bye.has(c));
		if (round === 1) return qualifying;
		const winners = checkedWinners(winnersOfPrevious, faCupRoundSize(1) / 2);
		const inQualifying = new Set(qualifying);
		const stray = winners.filter((c) => !inQualifying.has(c));
		if (stray.length > 0) {
			throw new Error(
				`fa-cup: qualifying winners ${stray.join(",")} did not play the qualifying round`,
			);
		}
		return [...tier3, ...tier4, ...winners, ...byes];
	}
	if (round === UPPER_LEAGUES_ROUND) {
		const entering = [...tier1, ...tier2];
		const winners = checkedWinners(winnersOfPrevious, size - entering.length);
		const upper = new Set(entering);
		const stray = winners.filter((c) => upper.has(c));
		if (stray.length > 0) {
			throw new Error(
				`fa-cup: round-${round - 1} winners ${stray.join(",")} enter only in round ${round}`,
			);
		}
		return [...winners, ...entering];
	}
	return checkedWinners(winnersOfPrevious, size);
}

/** Pairs of an FA Cup round: open draw (cupDraw), the first club drawn at home. */
export function faCupDraw(clubs: readonly number[], rng: Rng): CupPair[] {
	return cupDraw(clubs, rng);
}

/**
 * Knockout rules of an FA Cup round: extra time and penalties in every round; the semi-final and
 * the final on a neutral pitch. Cup yellows never count.
 */
export function faCupMatchKind(round: number): Knockout {
	faCupRoundSize(round);
	return round >= FA_CUP_ROUNDS - 1
		? { neutral: true, countYellows: false }
		: { countYellows: false };
}

const FA_CUP_SEED = hashString("fa-cup");

/**
 * The stream of the FA Cup in a season of a game: round 0 = the byes, round r = the draw of round
 * r; stable across repeats.
 */
export function faCupRng(gameId: number, seasonNo: number, round: number): Rng {
	return createRng(deriveSeed(FA_CUP_SEED, gameId, seasonNo, round));
}
