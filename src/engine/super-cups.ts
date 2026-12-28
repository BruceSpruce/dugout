// The super cups of the career (S-33): the Community Shield (England, one match before the season) and
// the Supercopa de España (four clubs, two semi-finals and a final in the middle of the season).
// Nothing is drawn: the clubs and the pairs follow from the league table and the cup final of the
// season before. Every match is on a neutral pitch and yellow cards never count; the Shield goes to
// penalties straight after 90 minutes, the Supercopa plays extra time first.
// Pure module: no imports outside src/engine/.

import type { CupPair } from "./league-cup";
import type { Knockout } from "./live-match";

/** Rounds of the Community Shield: the match itself. */
export const COMMUNITY_SHIELD_ROUNDS = 1;
/** Rounds of the Supercopa: the semi-finals and the final. */
export const SUPERCOPA_ROUNDS = 2;

/** Clubs of the finished cup final; missing in a season without one. */
export type FinishedCupFinal = { winner: number; runnerUp: number };

const placeOf = (table: readonly number[], place: number): number => {
	const club = table[place - 1];
	if (club === undefined) {
		throw new Error(`super-cups: no club in place ${place} of the table`);
	}
	return club;
};

/** The pairs, checked: every club once. */
function distinct(pairs: CupPair[]): CupPair[] {
	const clubs = pairs.flatMap((p) => [p.home, p.away]);
	if (new Set(clubs).size !== clubs.length) {
		throw new Error(`super-cups: a club twice in ${clubs.join(",")}`);
	}
	return pairs;
}

/**
 * The Community Shield: the champion against the FA Cup winner, against the runner-up of the league
 * when the champion won the cup too or there was no final. `table` = club ids of the top league of
 * the season before, champion first.
 */
export function communityShieldPair(input: {
	table: readonly number[];
	cupWinner: number | null;
}): CupPair[] {
	const { table, cupWinner } = input;
	const champion = placeOf(table, 1);
	const rival =
		cupWinner === null || cupWinner === champion
			? placeOf(table, 2)
			: cupWinner;
	return distinct([{ home: champion, away: rival }]);
}

/**
 * The semi-finals of the Supercopa: champion against cup finalist, league runner-up against cup
 * winner. A cup finalist who is champion or runner-up leaves his cup place free. The finalists from
 * outside those two keep theirs; only then the free places, the winner's first, go to the best clubs
 * of the table that do not play yet.
 */
export function supercopaPairs(input: {
	table: readonly number[];
	cupFinal: FinishedCupFinal | null;
}): CupPair[] {
	const { table, cupFinal } = input;
	const champion = placeOf(table, 1);
	const second = placeOf(table, 2);
	const own = (club: number | undefined) =>
		club === champion || club === second ? undefined : club;
	const cupPlaces = [own(cupFinal?.winner), own(cupFinal?.runnerUp)];
	const taken = new Set([champion, second, ...cupPlaces]);
	const free = table.filter((club) => !taken.has(club));
	const [cupWinner, cupRunnerUp] = cupPlaces.map(
		(club) => club ?? placeOf(free.splice(0, 1), 1),
	) as [number, number];
	return distinct([
		{ home: champion, away: cupRunnerUp },
		{ home: second, away: cupWinner },
	]);
}

/** A later round: the winners of the round before, in the order of its pairs. */
export function superCupNextRound(winners: readonly number[]): CupPair[] {
	if (winners.length === 0 || winners.length % 2 !== 0) {
		throw new Error(`super-cups: ${winners.length} winners cannot be paired`);
	}
	return distinct(
		winners.flatMap((home, i) =>
			i % 2 === 0 ? [{ home, away: winners[i + 1] as number }] : [],
		),
	);
}

const checkRound = (round: number, rounds: number) => {
	if (!Number.isInteger(round) || round < 1 || round > rounds) {
		throw new Error(`super-cups: round ${round} outside 1..${rounds}`);
	}
};

/** Clubs of a round of the Community Shield. */
export function communityShieldRoundSize(round: number): number {
	checkRound(round, COMMUNITY_SHIELD_ROUNDS);
	return 2;
}

/** Clubs of a round of the Supercopa: 4, 2. */
export function supercopaRoundSize(round: number): number {
	checkRound(round, SUPERCOPA_ROUNDS);
	return round === 1 ? 4 : 2;
}

/** The Community Shield: neutral pitch, penalties straight after 90 minutes. */
export function communityShieldMatchKind(round: number): Knockout {
	checkRound(round, COMMUNITY_SHIELD_ROUNDS);
	return { neutral: true, extraTime: false, countYellows: false };
}

/** The Supercopa: neutral pitch, extra time and penalties. */
export function supercopaMatchKind(round: number): Knockout {
	checkRound(round, SUPERCOPA_ROUNDS);
	return { neutral: true, countYellows: false };
}
