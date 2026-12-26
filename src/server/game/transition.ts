// The end of a season of a game: final tables, the play-off ties, the input of the world's
// promotions and relegations and the seeds of the next season. Pure functions, no DB; the SQL
// layer is load-transition.ts.

import { CAREER_LEAGUES } from "~/engine/career-leagues";
import { leagueTable, type TableRow } from "~/engine/club-strength";
import { deriveSeed } from "~/engine/live-match";
import {
	CAREER_LEAGUE_SIZES,
	CAREER_RULES,
	type CareerLeagueId,
	type ClubMove,
	playoffSemis,
	type TransitionInput,
	tieWinner,
} from "~/engine/season-transition";
import { PLAYOFF_ROUNDS } from "~/engine/world-calendar";

export type MatchResult = {
	fixtureId: number;
	homeGoals: number;
	awayGoals: number;
};

export type LeagueFixture = {
	fixtureId: number;
	leagueApiId: number;
	homeClubId: number;
	awayClubId: number;
};

export type ClubRef = { clubId: number; name: string };

/** A play-off match of a season: round 1 and 2 = the semi-final legs, 3 = the final. */
export type PlayoffMatch = {
	fixtureId: number;
	leagueApiId: number;
	round: number;
	homeClubId: number;
	awayClubId: number;
	/** Null = not played yet. */
	result: {
		/** Goals after 90 or 120 minutes, without the shootout. */
		homeGoals: number;
		awayGoals: number;
		extraTime: boolean;
		penalties?: { home: number; away: number };
	} | null;
};

/** The result of a play-off match as the winners are computed from it. */
export type PlayoffResult = {
	leagueApiId: number;
	round: number;
	homeClubId: number;
	awayClubId: number;
	homeGoals: number;
	awayGoals: number;
	penalties?: { home: number; away: number };
};

/** The played matches of `matches` in the shape of PlayoffResult. */
export function playoffResultsOf(matches: PlayoffMatch[]): PlayoffResult[] {
	return matches.flatMap(({ result, fixtureId: _fixtureId, ...m }) =>
		result
			? [
					{
						...m,
						homeGoals: result.homeGoals,
						awayGoals: result.awayGoals,
						...(result.penalties ? { penalties: result.penalties } : {}),
					},
				]
			: [],
	);
}

/**
 * Table per league (league api id) from its fixtures and the results of those fixtures; the order
 * of the standings screen (points, goal difference, goals for, name). Every club of the league's
 * fixtures has a row.
 */
export function finalTables(
	results: MatchResult[],
	fixtures: LeagueFixture[],
	clubs: ClubRef[],
): Map<number, TableRow[]> {
	const names = new Map(clubs.map((c) => [c.clubId, c.name]));
	const resultOf = new Map(results.map((r) => [r.fixtureId, r]));
	const byLeague = new Map<number, LeagueFixture[]>();
	for (const f of fixtures) {
		const list = byLeague.get(f.leagueApiId) ?? [];
		list.push(f);
		byLeague.set(f.leagueApiId, list);
	}
	return new Map(
		[...byLeague].map(([leagueApiId, list]) => {
			const ids = [
				...new Set(list.flatMap((f) => [f.homeClubId, f.awayClubId])),
			];
			const played = list.flatMap((f) => {
				const r = resultOf.get(f.fixtureId);
				return r
					? [{ ...f, homeGoals: r.homeGoals, awayGoals: r.awayGoals }]
					: [];
			});
			return [
				leagueApiId,
				leagueTable(
					played,
					ids.map((clubId) => ({
						clubId,
						name: names.get(clubId) ?? `#${clubId}`,
					})),
				),
			];
		}),
	);
}

/** Winner of a final (one match): the goals, else the shootout; throws when it has none. */
export function finalWinner(match: Omit<PlayoffResult, "leagueApiId">): number {
	const { homeGoals, awayGoals, penalties } = match;
	if (homeGoals !== awayGoals) {
		return homeGoals > awayGoals ? match.homeClubId : match.awayClubId;
	}
	if (!penalties || penalties.home === penalties.away) {
		throw new Error("transition: level final without a shootout winner");
	}
	return penalties.home > penalties.away ? match.homeClubId : match.awayClubId;
}

/**
 * The input of transitionWorld from a finished season: the final table of every league and the
 * winner of every league's play-off final (a league without a final has none, and
 * transitionWorld rejects that). `seed` draws the pool groups (transitionSeed).
 */
export function transitionInputOf(
	results: MatchResult[],
	fixtures: LeagueFixture[],
	playoffResults: PlayoffResult[],
	clubs: ClubRef[],
	seed: number,
): TransitionInput {
	const tables = Object.fromEntries(
		[...finalTables(results, fixtures, clubs)].map(([leagueApiId, rows]) => [
			leagueApiId,
			rows.map((r) => r.clubId),
		]),
	);
	const playoffWinners = Object.fromEntries(
		playoffResults
			.filter((r) => r.round === PLAYOFF_ROUNDS)
			.map((r) => [r.leagueApiId, finalWinner(r)]),
	);
	return { tables, playoffWinners, seed };
}

/** The leagues of the career world with a promotion play-off. */
export const PLAYOFF_LEAGUES: number[] = CAREER_LEAGUES.map(
	(l) => l.leagueApiId,
).filter((id) => CAREER_RULES[id as CareerLeagueId].playoff);

/** A match to be created: its round and clubs. */
export type NewMatch = { round: number; home: number; away: number };

/**
 * Both legs of both semi-finals from the final table (club ids, champion first): the first legs in
 * round 1 (playoffSemis), the second ones in round 2 with the clubs swapped.
 */
export function semiFinalMatches(
	leagueApiId: number,
	table: number[],
): NewMatch[] {
	const pairs = playoffSemis(leagueApiId, table);
	return [
		...pairs.map((p) => ({ round: 1, home: p.home, away: p.away })),
		...pairs.map((p) => ({ round: 2, home: p.away, away: p.home })),
	];
}

export type PlayoffTie = {
	/** The first leg and, when it exists, the second one (clubs swapped). */
	legs: PlayoffMatch[];
	/** Null until both legs are played. */
	winnerClubId: number | null;
};

/**
 * Goals of a two-legged tie over its played legs, from the view of the first leg's home and away
 * club (`legs` = first leg, then the second one with the clubs swapped); null before the first leg.
 */
export function aggregateOf(
	legs: PlayoffMatch[],
): { home: number; away: number } | null {
	const [first, second] = legs;
	if (!first?.result) return null;
	return {
		home: first.result.homeGoals + (second?.result?.awayGoals ?? 0),
		away: first.result.awayGoals + (second?.result?.homeGoals ?? 0),
	};
}

/** The two-legged ties of one league's play-off, in the order their first legs were created. */
function tiesOf(matches: PlayoffMatch[]): PlayoffTie[] {
	return matches
		.filter((m) => m.round === 1)
		.sort((a, b) => a.fixtureId - b.fixtureId)
		.map((first) => {
			const second = matches.find(
				(m) =>
					m.round === 2 &&
					m.homeClubId === first.awayClubId &&
					m.awayClubId === first.homeClubId,
			);
			const legs = second ? [first, second] : [first];
			const played = (m: PlayoffMatch) =>
				m.result && {
					home: m.homeClubId,
					away: m.awayClubId,
					...m.result,
				};
			const a = played(first);
			const b = second ? played(second) : null;
			return { legs, winnerClubId: a && b ? tieWinner(a, b) : null };
		});
}

/**
 * The final of one league's play-off from its semi-finals: the winners of the first and the second
 * tie (the first one is listed as the home club; the pitch is neutral). Throws while a tie has no
 * winner.
 */
export function finalMatchOf(matches: PlayoffMatch[]): NewMatch {
	const [home, away] = tiesOf(matches).map((t) => t.winnerClubId);
	if (
		home === null ||
		home === undefined ||
		away === null ||
		away === undefined
	) {
		throw new Error("transition: the semi-finals are not decided");
	}
	return { round: PLAYOFF_ROUNDS, home, away };
}

export type PlayoffLadder = {
	leagueApiId: number;
	semis: PlayoffTie[];
	/** Null before the final exists. */
	final: (PlayoffMatch & { winnerClubId: number | null }) | null;
};

/** The play-off of every league with matches in `matches`, by league api id. */
export function playoffLadders(matches: PlayoffMatch[]): PlayoffLadder[] {
	const leagues = [...new Set(matches.map((m) => m.leagueApiId))].sort(
		(a, b) => a - b,
	);
	return leagues.map((leagueApiId) => {
		const own = matches.filter((m) => m.leagueApiId === leagueApiId);
		const final = own.find((m) => m.round === PLAYOFF_ROUNDS);
		return {
			leagueApiId,
			semis: tiesOf(own),
			final: final
				? {
						...final,
						winnerClubId: final.result
							? finalWinner({ ...final, ...final.result })
							: null,
					}
				: null,
		};
	});
}

/**
 * How a club of a finished season moves: its final place in its league and whether it won that
 * league's play-off (the rules of transitionWorld for one club). Null = it stays, also for a league
 * outside the career world.
 */
export function moveOfClub(
	leagueApiId: number,
	position: number,
	wonPlayoff: boolean,
): ClubMove["kind"] | null {
	const rules = CAREER_RULES[leagueApiId as CareerLeagueId];
	if (!rules || position < 1) return null;
	if (position <= rules.promoted) return "promoted";
	if (wonPlayoff) return "playoff";
	const size = CAREER_LEAGUE_SIZES[leagueApiId as CareerLeagueId];
	return position > size - rules.relegated ? "relegated" : null;
}

// --- seeds and keys -------------------------------------------------------------------------

/** Key of the pool-group draw, apart from the league ids that key the schedules. */
const TRANSITION_KEY = 0x7a45;

/** Seed of the pool-group draw at the end of season `seasonNo` (the same on every retry). */
export const transitionSeed = (gameId: number, seasonNo: number): number =>
	deriveSeed(gameId, seasonNo, TRANSITION_KEY);

/** Seed of one league's schedule in season `seasonNo`. */
export const scheduleSeed = (
	gameId: number,
	seasonNo: number,
	leagueApiId: number,
): number => deriveSeed(gameId, seasonNo, leagueApiId);

/** `fixture.source_key` of a league match of a competition of a game. */
export const leagueSourceKey = (
	gameId: number,
	seasonNo: number,
	leagueApiId: number,
	match: NewMatch,
): string =>
	`game:${gameId}:${seasonNo}:${leagueApiId}:${match.round}:${match.home}`;

/** `fixture.source_key` of a play-off match. */
export const playoffSourceKey = (
	gameId: number,
	seasonNo: number,
	leagueApiId: number,
	match: NewMatch,
): string =>
	`game:${gameId}:${seasonNo}:${leagueApiId}:po:${match.round}:${match.home}`;
