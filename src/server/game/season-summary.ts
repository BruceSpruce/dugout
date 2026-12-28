// Season summary and game history: pure functions over the game's own results, no DB.

import { careerLeagueOf, countryRank } from "~/engine/career-leagues";
import type { FixtureResult, TableRow } from "~/engine/club-strength";
import { leagueStats } from "~/engine/season";
import type { ClubMove } from "~/engine/season-transition";
import type { BlockedReserve } from "~/engine/spanish-transition";
import { CALENDAR } from "~/engine/world-calendar";
import { type CupFinal, cupFinalWinner } from "./cup";
import type { PlayoffFinal, SeasonOutcome } from "./load-transition";
import { buildStandings } from "./standings";
import {
	aggregateOf,
	finalTables,
	finalWinner,
	moveOfClub,
	type PlayoffMatch,
	type PlayoffSource,
	type PlayoffTie,
	playoffLadders,
	playoffResultsOf,
	playoffsDecided,
	worldTransitionOf,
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
	/** Winner and final of every cup of the season with a played final, in the order of `cupFinals`. */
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
	/** 1, 2 = the semi-final legs, then the final: 3 (England) or its legs 3 and 4 (Spain). */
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
	/** Level after extra time and no shootout: the club placed higher went through (Spain). */
	byPosition: boolean;
};

export type SummaryPlayoff = {
	/** The league holding the competition; in Spain its clubs can come from another group. */
	leagueApiId: number;
	/** `game_playout` = against relegation: `semis` are its ties and no final follows. */
	squadSource: PlayoffSource;
	semis: SummaryPlayoffTie[];
	/** The final of one match (England). */
	final: (SummaryPlayoffMatch & { winnerClubId: number | null }) | null;
	/** The two-legged final (Spain). */
	finalTie: SummaryPlayoffTie | null;
};

/** A Spanish reserve team whose season ended otherwise because of its senior team. */
export type SummaryReserve = Club & { leagueApiId: number; senior: Club };

export type SeasonTransition = {
	/** Final table of every league of the season's world, by country, then tier. */
	tables: { leagueApiId: number; tier: number; table: TableRow[] }[];
	/** Promotions and relegations; empty for a season without decided play-offs. */
	moves: (ClubMove & { name: string })[];
	/** Clubs of every league next season, by league api id; empty like `moves`. */
	nextLeagues: Record<number, number[]>;
	/** Reserve teams that missed a promotion because of their senior team, and what they missed. */
	blocked: (SummaryReserve & { lost: BlockedReserve["lost"] })[];
	/** Reserve teams sent down because their senior team came down to their tier. */
	dragged: SummaryReserve[];
	/** The play-offs of every country. */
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
	const next = playoffsDecided(
		playoffResultsOf(outcome.playoffs),
		tables.map((t) => t.leagueApiId),
	)
		? worldTransitionOf(outcome, seed)
		: null;
	const reserve = (r: {
		clubId: number;
		leagueApiId: number;
		seniorClubId: number;
	}): SummaryReserve => ({
		...club(r.clubId),
		leagueApiId: r.leagueApiId,
		senior: club(r.seniorClubId),
	});
	return {
		tables,
		moves: (next?.moves ?? []).map((m) => ({
			...m,
			name: club(m.clubId).name,
		})),
		nextLeagues: next?.leagues ?? {},
		blocked: (next?.blocked ?? []).map((b) => ({
			...reserve(b),
			lost: b.lost,
		})),
		dragged: (next?.dragged ?? []).map(reserve),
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
	const tie = (t: PlayoffTie): SummaryPlayoffTie => {
		const aggregate = aggregateOf(t.legs);
		return {
			legs: t.legs.map(match),
			aggregate,
			winnerClubId: t.winnerClubId,
			byPosition:
				t.winnerClubId !== null &&
				aggregate?.home === aggregate?.away &&
				!t.legs[1]?.result?.penalties,
		};
	};
	return playoffLadders(matches).map((l) => ({
		leagueApiId: l.leagueApiId,
		squadSource: l.squadSource,
		semis: l.semis.map(tie),
		final: l.final && {
			...match(l.final),
			winnerClubId: l.final.winnerClubId,
		},
		finalTie: l.finalTie && tie(l.finalTie),
	}));
}

/** The end of one league's season: its champion and who left it. */
export type SeasonLeagueEnd = {
	leagueApiId: number;
	tier: number;
	champion: string;
	/** Promoted directly from the table, by final place. */
	promoted: Club[];
	/**
	 * Promoted through the play-offs, by final place; in Spain a group can have several of them or
	 * none. Empty for a league without a play-off.
	 */
	playoff: Club[];
	/** Relegated, by final place, with the league each one goes to. */
	relegated: (Club & { to: number })[];
	/** Its reserve teams held back or sent down because of their senior team (Spain). */
	blocked: SeasonTransition["blocked"];
	dragged: SeasonTransition["dragged"];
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
	// From the new leagues: a Spanish club can stay in its tier and still change its group.
	const nextLeague = Object.entries(transition.nextLeagues).find(
		([, clubIds]) => userClubId !== null && clubIds.includes(userClubId),
	);
	const club = ({ clubId, name }: (typeof moves)[number]): Club => ({
		clubId,
		name,
	});
	return {
		leagues: transition.tables.map(({ leagueApiId, tier, table }) => {
			const left = moves.filter((m) => m.from === leagueApiId);
			return {
				leagueApiId,
				tier,
				champion: table[0]?.name ?? "",
				promoted: left.filter((m) => m.kind === "promoted").map(club),
				playoff: left.filter((m) => m.kind === "playoff").map(club),
				relegated: left
					.filter((m) => m.kind === "relegated")
					.map((m) => ({ ...club(m), to: m.to })),
				blocked: transition.blocked.filter(
					(b) => b.leagueApiId === leagueApiId,
				),
				dragged: transition.dragged.filter(
					(d) => d.leagueApiId === leagueApiId,
				),
			};
		}),
		hasMoves,
		next: hasMoves
			? {
					leagueApiId: nextLeague ? Number(nextLeague[0]) : userLeagueApiId,
					move: own?.kind ?? "stayed",
				}
			: null,
	};
}

/**
 * How the user's club moved after a completed season without an evaluated goal: from its place in
 * his league and the play-off finals of the game (England only, see moveOfClub). Null = it stayed,
 * also in a season played without play-offs.
 */
export function seasonMove(input: {
	seasonNo: number;
	leagueApiId: number;
	position: number;
	clubId: number;
	/** Played finals of the game (any season and league), as loadPlayoffFinals reads them. */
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
 * The move the evaluation of the season stored (`stored`: the evaluated season row of the club, the
 * user's or that of the coach who took it over from him), else seasonMove; the two meanings of null
 * apart: `stayed` in a season decided with play-offs, null (unknown) in a season played without them
 * and for a Spanish club without a stored move (its place alone does not tell, see moveOfClub).
 */
export function historyMove(
	input: Parameters<typeof seasonMove>[0] & {
		stored?: { move: ClubMove["kind"] | null };
	},
): HistoryMove | null {
	if (!input.finals.some((f) => f.seasonNo === input.seasonNo)) return null;
	if (input.stored) return input.stored.move ?? "stayed";
	if (careerLeagueOf(input.leagueApiId).country !== "England") return null;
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
