// Season summary and game history: pure functions over the game's own results, no DB.

import type { FixtureResult, TableRow } from "~/engine/club-strength";
import { leagueStats } from "~/engine/season";
import { type ClubMove, transitionWorld } from "~/engine/season-transition";
import { PLAYOFF_ROUNDS, SEASON_END_STEP } from "~/engine/world-calendar";
import type { PlayoffFinal, SeasonOutcome } from "./load-transition";
import { buildStandings } from "./standings";
import {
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

/** Table (same order as the round screen), champion, the user's line and league stats. */
export function seasonSummary(input: {
	seasonNo: number;
	clubs: Club[];
	results: FixtureResult[];
	userClubId: number;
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
	};
}

/**
 * Completed seasons (the caller passes only season_no < the game's season_no) and the
 * all-time table, ordered by points, goal difference, goals for, name. A season's own `clubs`
 * (the user's league of that season) replace `clubs` for that season.
 */
export function gameHistory(input: {
	clubs: Club[];
	seasons: { seasonNo: number; results: FixtureResult[]; clubs?: Club[] }[];
	userClubId: number;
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
			userClubId,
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
 * Seasons below this number are completed: the current one too once it is finished (step
 * SEASON_END_STEP), before the next season starts.
 */
export const completedBefore = (at: { seasonNo: number; step: number }) =>
	at.step >= SEASON_END_STEP ? at.seasonNo + 1 : at.seasonNo;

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

export type SummaryPlayoff = {
	leagueApiId: number;
	semis: { legs: SummaryPlayoffMatch[]; winnerClubId: number | null }[];
	final: (SummaryPlayoffMatch & { winnerClubId: number | null }) | null;
};

export type SeasonTransition = {
	/** Final table of every league of the season's world, by tier. */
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
	const names = new Map(clubs.map((c) => [c.clubId, c.name]));
	const club = (clubId: number): Club => ({
		clubId,
		name: names.get(clubId) ?? `#${clubId}`,
	});
	const tierOf = (leagueApiId: number) => outcome.tiers.get(leagueApiId) ?? 0;
	const tables = [...finalTables(results, fixtures, clubs)]
		.map(([leagueApiId, table]) => ({
			leagueApiId,
			tier: tierOf(leagueApiId),
			table,
		}))
		.sort((a, b) => a.tier - b.tier || a.leagueApiId - b.leagueApiId);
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
	const match = (m: PlayoffMatch): SummaryPlayoffMatch => ({
		fixtureId: m.fixtureId,
		round: m.round,
		home: club(m.homeClubId),
		away: club(m.awayClubId),
		result: m.result,
	});
	return {
		tables,
		moves: moves.map((m) => ({ ...m, name: club(m.clubId).name })),
		playoffs: playoffLadders(outcome.playoffs).map((l) => ({
			leagueApiId: l.leagueApiId,
			semis: l.semis.map((t) => ({
				legs: t.legs.map(match),
				winnerClubId: t.winnerClubId,
			})),
			final: l.final && {
				...match(l.final),
				winnerClubId: l.final.winnerClubId,
			},
		})),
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
