// Season summary and game history: pure functions over the game's own results, no DB.

import { countryRank } from "~/engine/career-leagues";
import type { FixtureResult, TableRow } from "~/engine/club-strength";
import { leagueStats } from "~/engine/season";
import { type ClubMove, transitionWorld } from "~/engine/season-transition";
import { CALENDAR, PLAYOFF_ROUNDS } from "~/engine/world-calendar";
import { type CupFinal, cupFinalWinner } from "./cup";
import type { PlayoffFinal, SeasonOutcome } from "./load-transition";
import { buildStandings } from "./standings";
import {
	aggregateOf,
	finalTables,
	finalWinner,
	moveOfClub,
	PLAYOFF_LEAGUES,
	type PlayoffMatch,
	playoffLadders,
	playoffResultsOf,
	transitionInputOf,
} from "./transition";

type Club = { clubId: number; name: string };

export type SummaryRow = TableRow & {
	won: number;
	drawn: number;
	lost: number;
	goalsAgainst: number;
};

/** A cup of a season: its winner and its final (`final.cup` = the cup). */
export type SummaryCup = {
	winnerClubId: number;
	final: CupFinal & { result: NonNullable<CupFinal["result"]> };
};

/** The summary part of a season's cup final (null before it is played or without a cup). */
export function summaryCup(
	final: CupFinal | null | undefined,
): SummaryCup | null {
	if (!final?.result) return null;
	const winnerClubId = cupFinalWinner(final);
	if (winnerClubId === null) return null;
	return { winnerClubId, final: { ...final, result: final.result } };
}

export type SeasonSummary = {
	seasonNo: number;
	champion: string;
	table: SummaryRow[];
	user: {
		position: number;
		points: number;
		won: number;
		drawn: number;
		lost: number;
		goalsFor: number;
		goalsAgainst: number;
	};
	stats: {
		matches: number;
		goalsPerMatch: number;
		homeWinPct: number;
		drawPct: number;
		awayWinPct: number;
	};
	/** Winner and final of every cup of the season with a played final (League Cup first). */
	cups: SummaryCup[];
};

export type GameHistory = {
	seasons: {
		seasonNo: number;
		champion: string;
		position: number;
		points: number;
		won: number;
		drawn: number;
		lost: number;
		goalsFor: number;
		goalsAgainst: number;
		goalDiff: number;
	}[];
	allTime: {
		clubId: number;
		name: string;
		seasons: number;
		titles: number;
		played: number;
		won: number;
		drawn: number;
		lost: number;
		goalsFor: number;
		goalsAgainst: number;
		goalDiff: number;
		points: number;
	}[];
};

/**
 * Table (same order as the round screen), champion, the user's line, league stats and the cups
 * (`cupFinals`: the season's finals, loadCupFinals; a cup without a played final is left out).
 */
export function seasonSummary(input: {
	seasonNo: number;
	clubs: Club[];
	results: FixtureResult[];
	/** Null = no user's club (his line is all zero). */
	userClubId: number | null;
	cupFinals?: readonly CupFinal[];
}): SeasonSummary {
	const { seasonNo, clubs, results, userClubId } = input;
	// Same model as the round screen; results carry no fixture ids here, so number them.
	const numbered = results.map((r, i) => ({ ...r, fixtureId: i + 1 }));
	const table: SummaryRow[] = buildStandings({
		clubs: clubs.map((c) => ({
			clubId: c.clubId,
			name: c.name,
			code: null,
			logoUrl: null,
			country: null,
		})),
		fixtures: numbered.map((r) => ({ ...r, round: 0 })),
		results: numbered,
		goals: [],
	}).table.all.map((r) => ({
		clubId: r.clubId,
		name: r.name,
		position: r.position,
		played: r.played,
		points: r.points,
		goalDiff: r.goalDiff,
		goalsFor: r.goalsFor,
		won: r.won,
		drawn: r.drawn,
		lost: r.lost,
		goalsAgainst: r.goalsAgainst,
	}));
	const u = table.find((r) => r.clubId === userClubId);
	const s = leagueStats(results, clubs);
	return {
		seasonNo,
		champion: table[0]?.name ?? "",
		table,
		user: {
			position: u?.position ?? 0,
			points: u?.points ?? 0,
			won: u?.won ?? 0,
			drawn: u?.drawn ?? 0,
			lost: u?.lost ?? 0,
			goalsFor: u?.goalsFor ?? 0,
			goalsAgainst: u?.goalsAgainst ?? 0,
		},
		stats: {
			matches: s.matches,
			goalsPerMatch: s.goalsPerMatch,
			homeWinPct: s.homeWinPct,
			drawPct: s.drawPct,
			awayWinPct: s.awayWinPct,
		},
		cups: (input.cupFinals ?? []).flatMap((f) => {
			const cup = summaryCup(f);
			return cup ? [cup] : [];
		}),
	};
}

/**
 * Completed seasons (the caller passes only season_no < the game's season_no) and the
 * all-time table, ordered by points, goal difference, goals for, name. A season's own `clubs`
 * (the user's league of that season) replace `clubs` for that season, and its own `userClubId`
 * (the user's club of that season) replaces `userClubId`.
 */
export function gameHistory(input: {
	clubs: Club[];
	seasons: {
		seasonNo: number;
		results: FixtureResult[];
		clubs?: Club[];
		userClubId?: number;
	}[];
	userClubId: number | null;
}): GameHistory {
	const { clubs, userClubId } = input;
	const sorted = [...input.seasons].sort((a, b) => a.seasonNo - b.seasonNo);
	const all = new Map<number, GameHistory["allTime"][number]>();
	const seasons: GameHistory["seasons"] = [];
	for (const season of sorted) {
		const s = seasonSummary({
			seasonNo: season.seasonNo,
			clubs: season.clubs ?? clubs,
			results: season.results,
			userClubId: season.userClubId ?? userClubId,
		});
		seasons.push({
			seasonNo: s.seasonNo,
			champion: s.champion,
			...s.user,
			goalDiff: s.user.goalsFor - s.user.goalsAgainst,
		});
		for (const row of s.table) {
			const a = all.get(row.clubId) ?? {
				clubId: row.clubId,
				name: row.name,
				seasons: 0,
				titles: 0,
				played: 0,
				won: 0,
				drawn: 0,
				lost: 0,
				goalsFor: 0,
				goalsAgainst: 0,
				goalDiff: 0,
				points: 0,
			};
			a.seasons += 1;
			if (row.position === 1) a.titles += 1;
			a.played += row.played;
			a.won += row.won;
			a.drawn += row.drawn;
			a.lost += row.lost;
			a.goalsFor += row.goalsFor;
			a.goalsAgainst += row.goalsAgainst;
			a.goalDiff += row.goalsFor - row.goalsAgainst;
			a.points += row.points;
			all.set(row.clubId, a);
		}
	}
	const allTime = [...all.values()].sort(
		(a, b) =>
			b.points - a.points ||
			b.goalDiff - a.goalDiff ||
			b.goalsFor - a.goalsFor ||
			a.name.localeCompare(b.name),
	);
	return { seasons, allTime };
}

/**
 * Seasons below this number are completed: the current one too once it is finished (position
 * CALENDAR.SEASON_END_POSITION), before the next season starts.
 */
export const completedBefore = (at: { seasonNo: number; step: number }) =>
	at.step >= CALENDAR.SEASON_END_POSITION ? at.seasonNo + 1 : at.seasonNo;

/** A play-off match of the season summary with the clubs' names. */
export type SummaryPlayoffMatch = {
	fixtureId: number;
	/** 1, 2 = the semi-final legs, 3 = the final. */
	round: number;
	home: Club;
	away: Club;
	/** Goals after 90 or 120 minutes, extra time and the shootout; null = not played. */
	result: PlayoffMatch["result"];
};

export type SummaryPlayoffTie = {
	/** The first leg and, when it exists, the second one (clubs swapped). */
	legs: SummaryPlayoffMatch[];
	/** Goals of the first leg's home and away club over the played legs; null before the first. */
	aggregate: { home: number; away: number } | null;
	/** Null until both legs are played. */
	winnerClubId: number | null;
};

export type SummaryPlayoff = {
	leagueApiId: number;
	semis: SummaryPlayoffTie[];
	final: (SummaryPlayoffMatch & { winnerClubId: number | null }) | null;
};

export type SeasonTransition = {
	/** Final table of every league of the season's world, by country, then tier. */
	tables: { leagueApiId: number; tier: number; table: TableRow[] }[];
	/** Promotions and relegations; empty for a season without decided play-offs. */
	moves: (ClubMove & { name: string })[];
	playoffs: SummaryPlayoff[];
};

/**
 * The end of a season across the whole world: every final table, the play-off ladders and the
 * moves, computed again from the results (`seed` = the game's transitionSeed of that season, so
 * they are the ones the next season was built from). A season played without play-offs has no
 * moves.
 */
export function seasonTransition(
	outcome: SeasonOutcome,
	seed: number,
): SeasonTransition {
	const { fixtures, results, clubs } = outcome;
	const club = clubOf(clubs);
	const tierOf = (leagueApiId: number) => outcome.tiers.get(leagueApiId) ?? 0;
	const tables = [...finalTables(results, fixtures, clubs)]
		.map(([leagueApiId, table]) => ({
			leagueApiId,
			tier: tierOf(leagueApiId),
			table,
		}))
		.sort(
			(a, b) =>
				countryRank(a.leagueApiId) - countryRank(b.leagueApiId) ||
				a.tier - b.tier ||
				a.leagueApiId - b.leagueApiId,
		);
	const playoffResults = playoffResultsOf(outcome.playoffs);
	const decided = PLAYOFF_LEAGUES.every((leagueApiId) =>
		playoffResults.some(
			(r) => r.leagueApiId === leagueApiId && r.round === PLAYOFF_ROUNDS,
		),
	);
	const moves = decided
		? transitionWorld(
				transitionInputOf(results, fixtures, playoffResults, clubs, seed),
			).moves
		: [];
	return {
		tables,
		moves: moves.map((m) => ({ ...m, name: club(m.clubId).name })),
		playoffs: summaryPlayoffs(outcome.playoffs, clubs),
	};
}

/** A club by id with its name from `clubs` ("#id" for one not listed). */
function clubOf(clubs: Club[]): (clubId: number) => Club {
	const names = new Map(clubs.map((c) => [c.clubId, c.name]));
	return (clubId) => ({ clubId, name: names.get(clubId) ?? `#${clubId}` });
}

/** The play-off ladder of every league with matches in `matches`, with the clubs' names. */
export function summaryPlayoffs(
	matches: PlayoffMatch[],
	clubs: Club[],
): SummaryPlayoff[] {
	const club = clubOf(clubs);
	const match = (m: PlayoffMatch): SummaryPlayoffMatch => ({
		fixtureId: m.fixtureId,
		round: m.round,
		home: club(m.homeClubId),
		away: club(m.awayClubId),
		result: m.result,
	});
	return playoffLadders(matches).map((l) => ({
		leagueApiId: l.leagueApiId,
		semis: l.semis.map((t) => ({
			legs: t.legs.map(match),
			aggregate: aggregateOf(t.legs),
			winnerClubId: t.winnerClubId,
		})),
		final: l.final && {
			...match(l.final),
			winnerClubId: l.final.winnerClubId,
		},
	}));
}

/** The end of one league's season: its champion and who left it. */
export type SeasonLeagueEnd = {
	leagueApiId: number;
	tier: number;
	champion: string;
	/** Promoted directly from the table, by final place. */
	promoted: Club[];
	/** The play-off winner; null for a league without a play-off. */
	playoff: Club | null;
	/** Relegated, by final place, with the league each one goes to. */
	relegated: (Club & { to: number })[];
};

export type SeasonOverview = {
	/** Every league of the season's world, by country, then tier. */
	leagues: SeasonLeagueEnd[];
	/** False for a season without decided play-offs: nobody moved. */
	hasMoves: boolean;
	/** The user's league in the next season and how he got there; null without moves. */
	next: { leagueApiId: number; move: HistoryMove } | null;
};

/** What the end-of-season screen shows of a season's transition, for the user's club. */
export function seasonOverview(
	transition: SeasonTransition,
	userClubId: number | null,
	userLeagueApiId: number,
): SeasonOverview {
	const { moves } = transition;
	const hasMoves = moves.length > 0;
	const own = moves.find((m) => m.clubId === userClubId);
	const club = ({ clubId, name }: (typeof moves)[number]): Club => ({
		clubId,
		name,
	});
	return {
		leagues: transition.tables.map(({ leagueApiId, tier, table }) => {
			const left = moves.filter((m) => m.from === leagueApiId);
			const playoff = left.find((m) => m.kind === "playoff");
			return {
				leagueApiId,
				tier,
				champion: table[0]?.name ?? "",
				promoted: left.filter((m) => m.kind === "promoted").map(club),
				playoff: playoff ? club(playoff) : null,
				relegated: left
					.filter((m) => m.kind === "relegated")
					.map((m) => ({ ...club(m), to: m.to })),
			};
		}),
		hasMoves,
		next: hasMoves
			? {
					leagueApiId: own?.to ?? userLeagueApiId,
					move: own?.kind ?? "stayed",
				}
			: null,
	};
}

/**
 * How the user's club moved after a completed season: from its place in his league and the
 * play-off finals of the game. Null = it stayed, also in a season played without play-offs.
 */
export function seasonMove(input: {
	seasonNo: number;
	leagueApiId: number;
	position: number;
	clubId: number;
	/** Played finals of the game (any season and league). */
	finals: PlayoffFinal[];
}): ClubMove["kind"] | null {
	const finals = input.finals.filter((f) => f.seasonNo === input.seasonNo);
	if (finals.length === 0) return null;
	const won = playoffResultsOf(
		finals.filter((f) => f.leagueApiId === input.leagueApiId),
	).some((r) => finalWinner(r) === input.clubId);
	return moveOfClub(input.leagueApiId, input.position, won);
}

/** How the user's club left a season, `stayed` included. */
export type HistoryMove = ClubMove["kind"] | "stayed";

/**
 * seasonMove with the two meanings of its null apart: `stayed` in a season decided with
 * play-offs, null (unknown, no moves) in a season played without them.
 */
export function historyMove(
	input: Parameters<typeof seasonMove>[0],
): HistoryMove | null {
	if (!input.finals.some((f) => f.seasonNo === input.seasonNo)) return null;
	return seasonMove(input) ?? "stayed";
}

/** Groups result rows by season, keeping only completed seasons (seasonNo < `current`, see completedBefore). */
export function completedSeasons(
	rows: (FixtureResult & { seasonNo: number })[],
	currentSeasonNo: number,
): { seasonNo: number; results: FixtureResult[] }[] {
	const bySeason = new Map<number, FixtureResult[]>();
	for (const { seasonNo, ...r } of rows) {
		if (seasonNo >= currentSeasonNo) continue;
		const list = bySeason.get(seasonNo) ?? [];
		list.push(r);
		bySeason.set(seasonNo, list);
	}
	return [...bySeason.entries()]
		.sort(([a], [b]) => a - b)
		.map(([seasonNo, results]) => ({ seasonNo, results }));
}
