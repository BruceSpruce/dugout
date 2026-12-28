// League Cup of the career (S-15): 92 clubs of tiers 1-4, seven single-match knockout rounds.
// Round 1: tiers 3 and 4 plus 8 drawn tier-2 clubs (56); round 2: the 28 winners, the other 16
// tier-2 clubs and the 20 tier-1 clubs (64); then the winners, down to the final. Rounds 1-6 go
// to penalties straight after a draw; the final is on a neutral pitch with extra time. Yellow
// cards of the cup do not count toward league bans.
// Draw: rounds 1-2 (CUP_SEEDED_ROUNDS) use pots: the better half of the entrants by league tier
// (random within a tier) is seeded, the other half unseeded, and every pair is one seeded plus one
// unseeded club; from round 3 the draw is open (cupDraw).
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import { deriveSeed, type Knockout } from "./live-match";
import { createRng, hashString, type Rng } from "./rng";

/** Rounds of the League Cup (the calendar has one slot per round: LEAGUE_CUP_AFTER_LEAGUE_STEPS). */
export const LEAGUE_CUP_ROUNDS = 7;

/** Clubs per tier the cup expects (PL, Championship, League One, League Two). */
export const CUP_TIER_SIZES = { 1: 20, 2: 24, 3: 24, 4: 24 } as const;

/** Tier-2 clubs drawn into round 1; the others enter in round 2 with tier 1. */
export const CUP_TIER2_IN_FIRST_ROUND = 8;

/** A cup match: the first club drawn is at home. */
export type CupPair = { home: number; away: number };

const tierOf = (
	clubsByTier: ReadonlyMap<number, readonly number[]>,
	tier: keyof typeof CUP_TIER_SIZES,
): number[] => {
	const clubs = [...(clubsByTier.get(tier) ?? [])].sort((a, b) => a - b);
	if (
		clubs.length !== CUP_TIER_SIZES[tier] ||
		new Set(clubs).size !== clubs.length
	) {
		throw new Error(
			`league-cup: tier ${tier} has ${clubs.length} clubs, expected ${CUP_TIER_SIZES[tier]} distinct`,
		);
	}
	return clubs;
};

/** Fisher-Yates shuffle of a copy of `items` (n - 1 rng() calls). */
export function shuffled<T>(items: readonly T[], rng: Rng): T[] {
	const out = [...items];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[out[i], out[j]] = [out[j] as T, out[i] as T];
	}
	return out;
}

/** Number of clubs in cup round `round` (1..LEAGUE_CUP_ROUNDS): 56, 64, 32, 16, 8, 4, 2. */
export function cupRoundSize(round: number): number {
	if (!Number.isInteger(round) || round < 1 || round > LEAGUE_CUP_ROUNDS) {
		throw new Error(
			`league-cup: round ${round} outside 1..${LEAGUE_CUP_ROUNDS}`,
		);
	}
	return round === 1 ? 56 : 2 ** (LEAGUE_CUP_ROUNDS + 1 - round);
}

/**
 * Clubs of cup round `round`, in a fixed order (the draw shuffles them). `clubsByTier` = the
 * season's league clubs per tier (1..4; throws unless 20/24/24/24 distinct clubs).
 * `winnersOfPrevious` = winners of round `round - 1` (ignored in round 1). `rng` draws the 8
 * tier-2 clubs of round 1 from the tier-2 clubs sorted by id: rounds 1 and 2 must get the same,
 * fresh stream (cupRng of round 1), so that round 2 adds exactly the other 16. Throws when the
 * winners do not fit the round.
 */
export function cupEntrants(
	round: number,
	clubsByTier: ReadonlyMap<number, readonly number[]>,
	winnersOfPrevious: readonly number[],
	rng: Rng,
): number[] {
	const size = cupRoundSize(round);
	const [tier1, tier2, tier3, tier4] = ([1, 2, 3, 4] as const).map((t) =>
		tierOf(clubsByTier, t),
	) as [number[], number[], number[], number[]];
	if (round <= 2) {
		const drawn = shuffled(tier2, rng).slice(0, CUP_TIER2_IN_FIRST_ROUND);
		const first = [...tier3, ...tier4, ...[...drawn].sort((a, b) => a - b)];
		if (round === 1) return first;
		const winners = checkedWinners(winnersOfPrevious, cupRoundSize(1) / 2);
		const inFirst = new Set(first);
		const stray = winners.filter((c) => !inFirst.has(c));
		if (stray.length > 0) {
			throw new Error(
				`league-cup: round-1 winners ${stray.join(",")} did not play round 1`,
			);
		}
		const taken = new Set(drawn);
		return [...winners, ...tier2.filter((c) => !taken.has(c)), ...tier1];
	}
	return checkedWinners(winnersOfPrevious, size);
}

const checkedWinners = (winners: readonly number[], count: number) => {
	if (winners.length !== count || new Set(winners).size !== winners.length) {
		throw new Error(
			`league-cup: ${winners.length} winners, expected ${count} distinct`,
		);
	}
	return [...winners];
};

/** Pairs of a round: the clubs shuffled by `rng`, paired in order, the first one at home. */
export function cupDraw(clubs: readonly number[], rng: Rng): CupPair[] {
	if (clubs.length % 2 !== 0 || new Set(clubs).size !== clubs.length) {
		throw new Error(
			`league-cup: draw of ${clubs.length} clubs needs an even number of distinct clubs`,
		);
	}
	const order = shuffled(clubs, rng);
	const pairs: CupPair[] = [];
	for (let i = 0; i < order.length; i += 2) {
		pairs.push({ home: order[i] as number, away: order[i + 1] as number });
	}
	return pairs;
}

/** Rounds drawn from seeded and unseeded pots; later rounds are an open draw. */
export const CUP_SEEDED_ROUNDS = 2;

/**
 * Seeded draw: entrants sorted by tier (higher league first, random order within a tier), the
 * first half seeded, the second unseeded; each pot is shuffled and the i-th seeded club meets the
 * i-th unseeded one. A coin flip of `rng` decides who is at home. Throws like cupDraw, and when
 * `tierOf` returns a non-integer.
 */
export function cupSeededDraw(
	clubs: readonly number[],
	tierOf: (clubId: number) => number,
	rng: Rng,
): CupPair[] {
	if (clubs.length % 2 !== 0 || new Set(clubs).size !== clubs.length) {
		throw new Error(
			`league-cup: draw of ${clubs.length} clubs needs an even number of distinct clubs`,
		);
	}
	const tiers = new Map<number, number>();
	for (const club of clubs) {
		const tier = tierOf(club);
		if (!Number.isInteger(tier)) {
			throw new Error(`league-cup: club ${club} has non-integer tier ${tier}`);
		}
		tiers.set(club, tier);
	}
	const byTier = shuffled(clubs, rng).sort(
		(a, b) => (tiers.get(a) as number) - (tiers.get(b) as number),
	);
	const half = byTier.length / 2;
	const seeded = shuffled(byTier.slice(0, half), rng);
	const unseeded = shuffled(byTier.slice(half), rng);
	return seeded.map((s, i) => {
		const u = unseeded[i] as number;
		return rng() < 0.5 ? { home: s, away: u } : { home: u, away: s };
	});
}

/** Draw of cup round `round`: pots in rounds 1..CUP_SEEDED_ROUNDS, open from round 3. */
export function cupRoundDraw(
	round: number,
	clubs: readonly number[],
	tierOf: (clubId: number) => number,
	rng: Rng,
): CupPair[] {
	return round <= CUP_SEEDED_ROUNDS
		? cupSeededDraw(clubs, tierOf, rng)
		: cupDraw(clubs, rng);
}

/**
 * Knockout rules of a cup round: rounds 1..LEAGUE_CUP_ROUNDS - 1 go to penalties straight after 90'; the
 * final is on a neutral pitch with extra time and penalties. Cup yellows never count.
 */
export function cupMatchKind(round: number): Knockout {
	cupRoundSize(round);
	return round === LEAGUE_CUP_ROUNDS
		? { neutral: true, countYellows: false }
		: { extraTime: false, countYellows: false };
}

/** A played cup match (goals after 90 or 120 minutes, without the shootout). */
export type CupResult = CupPair & {
	homeGoals: number;
	awayGoals: number;
	/** Shootout score; missing = no shootout. */
	penalties?: { home: number; away: number };
	/** Second leg: goals of THIS match's home and away club in the first one; missing = a single match. */
	firstLeg?: { home: number; away: number };
};

/**
 * Club id winning a cup match, or the tie of a second leg: more goals (of both legs together, no
 * away goals rule), else the shootout (as tieWinner). Throws without a winner.
 */
export function cupWinner(result: CupResult): number {
	const homeGoals = result.homeGoals + (result.firstLeg?.home ?? 0);
	const awayGoals = result.awayGoals + (result.firstLeg?.away ?? 0);
	if (homeGoals !== awayGoals) {
		return homeGoals > awayGoals ? result.home : result.away;
	}
	const pens = result.penalties;
	if (!pens || pens.home === pens.away) {
		throw new Error("league-cup: level match without a shootout winner");
	}
	return pens.home > pens.away ? result.home : result.away;
}

const CUP_SEED = hashString("league-cup");

/** The stream of the draw of cup round `round` in a season of a game: stable across repeats. */
export function cupRng(gameId: number, seasonNo: number, round: number): Rng {
	return createRng(deriveSeed(CUP_SEED, gameId, seasonNo, round));
}
