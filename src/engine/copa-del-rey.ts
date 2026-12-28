// Copa del Rey of the career: 126 first teams of the Spanish tiers 1-4 (no reserve teams, no pool),
// nine rounds (COPA_DEL_REY_ROUNDS): preliminary round, R1, R2, R3 (round of 32), round of 16,
// quarter-final, both legs of the semi-final, final. The clubs are ordered by their tier, then from
// the best one of the season before; tiers 1 and 2 play whole, tiers 3 and 4 fill the field up to
// 126. Round 1: the last 20 of the field; round 2: its 10 winners and every other club but the first
// four; round 4: those four (the top four of La Liga of the season before) join the 28 winners.
// Draw: rounds 2-5 from two pots, the highest league against the lowest; the others are open. The
// club of the lower league is at home in rounds 1-6, at equal tiers and in the semi-final the club
// drawn first. A level match goes to extra time and penalties; the first leg of the semi-final ends
// after 90 minutes with any result and the second one is decided by the goals of both legs (no away
// goals rule). The final is on a neutral pitch. Yellow cards of the cup do not count toward league
// bans.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import { type CupPair, cupDraw, shuffled } from "./league-cup";
import { deriveSeed, type Knockout } from "./live-match";
import { createRng, hashString, type Rng } from "./rng";

/** Rounds of the Copa del Rey, each leg of the semi-final one of them. */
export const COPA_DEL_REY_ROUNDS = 9;

/** Clubs that play the cup in a season. */
export const COPA_CLUBS = 126;

/** Clubs of tier 1 the cup expects. */
const TIER1_CLUBS = 20;

/** The best clubs of the field, which enter only in round BYES_ROUND. */
export const COPA_BYES = 4;
const BYES_ROUND = 4;

/** Rounds in which clubs enter the cup: only they read the clubs of the season (copaEntrants). */
export const COPA_ENTRY_ROUNDS: readonly number[] = [1, 2, BYES_ROUND];

/** Clubs of each round (round 1 = preliminary .. round 9 = final). */
const ROUND_SIZES = [20, 112, 56, 32, 16, 8, 4, 4, 2] as const;

/** First and last round drawn from two pots. */
const SEEDED_ROUNDS = { first: 2, last: 5 } as const;
/** Last round in which the club of the lower league is at home. */
const LOWER_AT_HOME_LAST_ROUND = 6;
/** The legs of the semi-final. */
const FIRST_LEG_ROUND = 7;
const SECOND_LEG_ROUND = 8;

/** Number of clubs in round `round` (1..COPA_DEL_REY_ROUNDS): 20, 112, 56, 32, 16, 8, 4, 4, 2. */
export function copaRoundSize(round: number): number {
	const size = Number.isInteger(round) ? ROUND_SIZES[round - 1] : undefined;
	if (size === undefined) {
		throw new Error(
			`copa-del-rey: round ${round} outside 1..${COPA_DEL_REY_ROUNDS}`,
		);
	}
	return size;
}

/** A club of Spain's tiers 1-4 as the cup orders it. */
export type CopaClub = {
	clubId: number;
	/** League tier of the club this season. */
	tier: number;
	/** A reserve team: it does not play the cup. */
	reserve: boolean;
	/**
	 * Its league and place in the season before (season 1 of a career: its start place, without points
	 * and goals).
	 */
	previous: {
		tier: number;
		position: number;
		points?: number;
		goalDiff?: number;
		goalsFor?: number;
	};
};

/**
 * The first teams per tier, each tier from the best club: tier, place, points, goal difference and
 * goals of the season before, then the club id (places repeat, the leagues of tiers 3 and 4 are
 * groups). The `clubsByTier` of copaEntrants.
 */
export function copaOrder(clubs: readonly CopaClub[]): Map<number, number[]> {
	const sorted = clubs
		.filter((c) => !c.reserve)
		.sort(
			({ previous: a, clubId: idA }, { previous: b, clubId: idB }) =>
				a.tier - b.tier ||
				a.position - b.position ||
				(b.points ?? 0) - (a.points ?? 0) ||
				(b.goalDiff ?? 0) - (a.goalDiff ?? 0) ||
				(b.goalsFor ?? 0) - (a.goalsFor ?? 0) ||
				idA - idB,
		);
	const byTier = new Map<number, number[]>();
	for (const { clubId, tier } of sorted) {
		byTier.set(tier, [...(byTier.get(tier) ?? []), clubId]);
	}
	return byTier;
}

/** The leg of the semi-final played in round `round`; null = a single match. */
export const copaLegOf = (round: number): 1 | 2 | null =>
	round === FIRST_LEG_ROUND ? 1 : round === SECOND_LEG_ROUND ? 2 : null;

/** Whether round `round` is drawn from two pots. */
export const copaIsSeeded = (round: number): boolean =>
	round >= SEEDED_ROUNDS.first && round <= SEEDED_ROUNDS.last;

/** The 126 clubs of the season from the best one; throws when the tiers cannot give them. */
function fieldOf(clubsByTier: ReadonlyMap<number, readonly number[]>) {
	const tiers = [1, 2, 3, 4].map((tier) => clubsByTier.get(tier) ?? []);
	const all = tiers.flat();
	if (tiers[0]?.length !== TIER1_CLUBS) {
		throw new Error(
			`copa-del-rey: tier 1 has ${tiers[0]?.length} clubs, expected ${TIER1_CLUBS}`,
		);
	}
	if (all.length < COPA_CLUBS || new Set(all).size !== all.length) {
		throw new Error(
			`copa-del-rey: ${all.length} clubs in tiers 1-4, expected at least ${COPA_CLUBS} distinct`,
		);
	}
	return all.slice(0, COPA_CLUBS);
}

function checkedWinners(winners: readonly number[], count: number): number[] {
	if (winners.length !== count || new Set(winners).size !== winners.length) {
		throw new Error(
			`copa-del-rey: ${winners.length} winners, expected ${count} distinct`,
		);
	}
	return [...winners];
}

/**
 * Clubs of round `round` in a fixed order (the draw shuffles them). `clubsByTier` = the season's
 * first teams per tier (1..4) without the reserve teams, each tier from the best club of the season
 * before; read only in COPA_ENTRY_ROUNDS. `winnersOfPrevious` = winners of round
 * `round - 1` (ignored in round 1), of round 9 the winners of the semi-final ties. Throws when the
 * tiers or the winners do not fit the round, and for the second leg, which has no draw.
 */
export function copaEntrants(
	round: number,
	clubsByTier: ReadonlyMap<number, readonly number[]>,
	winnersOfPrevious: readonly number[],
): number[] {
	const size = copaRoundSize(round);
	if (copaLegOf(round) === 2) {
		throw new Error("copa-del-rey: the second leg has the pairs of the first");
	}
	if (!COPA_ENTRY_ROUNDS.includes(round)) {
		return checkedWinners(winnersOfPrevious, size);
	}
	const field = fieldOf(clubsByTier);
	const preliminary = field.slice(-copaRoundSize(1));
	if (round === 1) return preliminary;
	const entering =
		round === 2
			? field.slice(COPA_BYES, -preliminary.length)
			: field.slice(0, COPA_BYES);
	const winners = checkedWinners(winnersOfPrevious, size - entering.length);
	const inField = new Set(round === 2 ? preliminary : field.slice(COPA_BYES));
	const stray = winners.filter((c) => !inField.has(c));
	if (stray.length > 0) {
		throw new Error(
			`copa-del-rey: clubs ${stray.join(",")} did not play round ${round - 1}`,
		);
	}
	return [...winners, ...entering];
}

/**
 * Draw from two pots: the clubs shuffled and sorted by tier, the first half seeded; the i-th club
 * meets the i-th from the end, so the highest league gets the lowest one. The pairs come out in random
 * order.
 */
function pottedDraw(
	clubs: readonly number[],
	tierOf: (clubId: number) => number,
	rng: Rng,
): CupPair[] {
	if (clubs.length % 2 !== 0 || new Set(clubs).size !== clubs.length) {
		throw new Error(
			`copa-del-rey: draw of ${clubs.length} clubs needs an even number of distinct clubs`,
		);
	}
	const order = shuffled(clubs, rng).sort((a, b) => tierOf(a) - tierOf(b));
	const pairs = order.slice(0, order.length / 2).map((home, i) => ({
		home,
		away: order[order.length - 1 - i] as number,
	}));
	return shuffled(pairs, rng);
}

/** Pairs of round `round` (see the header); the first club is at home. Throws for the second leg. */
export function copaDraw(
	round: number,
	clubs: readonly number[],
	tierOf: (clubId: number) => number,
	rng: Rng,
): CupPair[] {
	if (copaLegOf(round) === 2) {
		throw new Error("copa-del-rey: the second leg is not drawn");
	}
	const pairs = copaIsSeeded(round)
		? pottedDraw(clubs, tierOf, rng)
		: cupDraw(clubs, rng);
	if (round > LOWER_AT_HOME_LAST_ROUND) return pairs;
	return pairs.map((p) =>
		tierOf(p.away) > tierOf(p.home) ? { home: p.away, away: p.home } : p,
	);
}

/** Knockout rules of round `round`; the second leg still needs the goals of the first one. */
export function copaMatchKind(round: number): Knockout {
	copaRoundSize(round);
	if (copaLegOf(round) === 1) return { decides: false, countYellows: false };
	return round === COPA_DEL_REY_ROUNDS
		? { neutral: true, countYellows: false }
		: { countYellows: false };
}

const COPA_SEED = hashString("copa-del-rey");

/** The stream of the draw of round `round` in a season of a game: stable across repeats. */
export function copaRng(gameId: number, seasonNo: number, round: number): Rng {
	return createRng(deriveSeed(COPA_SEED, gameId, seasonNo, round));
}
