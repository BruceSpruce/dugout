import { describe, expect, it } from "vitest";

import type { FixtureResult } from "~/engine/club-strength";
import { CALENDAR } from "~/engine/world-calendar";
import type { PlayoffFinal } from "./load-transition";
import {
	completedBefore,
	completedSeasons,
	gameHistory,
	historyMove,
	type SeasonTransition,
	seasonMove,
	seasonOverview,
	seasonSummary,
	seasonTransition,
} from "./season-summary";

// 4 clubs, single round robin; club 1 (Delta) is the player.
const clubs = [
	{ clubId: 1, name: "Delta" },
	{ clubId: 2, name: "Alfa" },
	{ clubId: 3, name: "Charlie" },
	{ clubId: 4, name: "Bravo" },
];
const r = (h: number, a: number, hg: number, ag: number): FixtureResult => ({
	homeClubId: h,
	awayClubId: a,
	homeGoals: hg,
	awayGoals: ag,
});

// Season 1: Bravo 5 (W1 D2 L0, 6:3), Delta 4 (W1 D1 L1, 4:3), Charlie 4 (2:2), Alfa 3 (1:5).
const season1 = [
	r(1, 2, 2, 0),
	r(3, 4, 1, 1),
	r(1, 3, 0, 1),
	r(4, 2, 3, 0),
	r(1, 4, 2, 2),
	r(2, 3, 1, 0),
];
// Season 2: Delta 5 (W1 D2, 8:7), Bravo 4 (4:3), Alfa 4 (5:5), Charlie 2 (1:3).
const season2 = [
	r(1, 2, 5, 4),
	r(3, 4, 0, 2),
	r(1, 3, 1, 1),
	r(4, 2, 0, 1),
	r(1, 4, 2, 2),
	r(2, 3, 0, 0),
];

describe("seasonSummary", () => {
	it("table with W/D/L and goals against, champion, user line, stats", () => {
		const s = seasonSummary({
			seasonNo: 1,
			clubs,
			results: season1,
			userClubId: 1,
		});
		expect(s.seasonNo).toBe(1);
		expect(s.champion).toBe("Bravo");
		expect(
			s.table.map((t) => [
				t.name,
				t.position,
				t.played,
				t.won,
				t.drawn,
				t.lost,
				t.goalsFor,
				t.goalsAgainst,
				t.goalDiff,
				t.points,
			]),
		).toEqual([
			["Bravo", 1, 3, 1, 2, 0, 6, 3, 3, 5],
			["Delta", 2, 3, 1, 1, 1, 4, 3, 1, 4],
			["Charlie", 3, 3, 1, 1, 1, 2, 2, 0, 4],
			["Alfa", 4, 3, 1, 0, 2, 1, 5, -4, 3],
		]);
		expect(s.user).toEqual({
			position: 2,
			points: 4,
			won: 1,
			drawn: 1,
			lost: 1,
			goalsFor: 4,
			goalsAgainst: 3,
		});
		// 13 goals in 6 matches; home 3, draws 2, away 1.
		expect(s.stats.matches).toBe(6);
		expect(s.stats.goalsPerMatch).toBeCloseTo(13 / 6);
		expect(s.stats.homeWinPct).toBeCloseTo(50);
		expect(s.stats.drawPct).toBeCloseTo(100 / 3);
		expect(s.stats.awayWinPct).toBeCloseTo(100 / 6);
		expect(s.cups).toEqual([]);
	});

	it("League Cup: the winner of the played final, after the shootout too (league-cup p4)", () => {
		const final = {
			cup: 48 as const,
			seasonNo: 1,
			fixtureId: 900,
			home: { clubId: 7, name: "Wrexham" },
			away: { clubId: 1, name: "Delta" },
			homeLeagueApiId: 39,
			awayLeagueApiId: 40,
			result: {
				homeGoals: 2,
				awayGoals: 2,
				extraTime: true,
				homePens: 3,
				awayPens: 4,
			},
		};
		const s = seasonSummary({
			seasonNo: 1,
			clubs,
			results: season1,
			userClubId: 1,
			cupFinals: [final],
		});
		expect(s.cups).toEqual([{ winnerClubId: 1, final }]);
		const won = seasonSummary({
			seasonNo: 1,
			clubs,
			results: season1,
			userClubId: 1,
			cupFinals: [
				{
					...final,
					result: {
						...final.result,
						homeGoals: 3,
						homePens: null,
						awayPens: null,
					},
				},
			],
		});
		expect(won.cups[0]?.winnerClubId).toBe(7);
		expect(
			seasonSummary({
				seasonNo: 1,
				clubs,
				results: season1,
				userClubId: 1,
				cupFinals: [{ ...final, result: null }],
			}).cups,
		).toEqual([]);
		// Both cups: one entry per played final, in the order of the finals.
		const both = seasonSummary({
			seasonNo: 1,
			clubs,
			results: season1,
			userClubId: 1,
			cupFinals: [final, { ...final, cup: 45, fixtureId: 901 }],
		});
		expect(both.cups.map((c) => c.final.cup)).toEqual([48, 45]);
	});
});

describe("gameHistory", () => {
	const history = gameHistory({
		clubs,
		seasons: [
			{ seasonNo: 2, results: season2 },
			{ seasonNo: 1, results: season1 },
		],
		userClubId: 1,
	});

	it("lists completed seasons with champion and the user's line", () => {
		expect(history.seasons).toEqual([
			{
				seasonNo: 1,
				champion: "Bravo",
				position: 2,
				points: 4,
				won: 1,
				drawn: 1,
				lost: 1,
				goalsFor: 4,
				goalsAgainst: 3,
				goalDiff: 1,
			},
			{
				seasonNo: 2,
				champion: "Delta",
				position: 1,
				points: 5,
				won: 1,
				drawn: 2,
				lost: 0,
				goalsFor: 8,
				goalsAgainst: 7,
				goalDiff: 1,
			},
		]);
	});

	it("all-time table: sums, titles, tie on points broken by goal difference", () => {
		// Bravo and Delta both 9 points: Bravo +4 (10:6) ahead of Delta +2 (12:10)
		// although Delta scored more.
		expect(history.allTime).toEqual([
			{
				clubId: 4,
				name: "Bravo",
				seasons: 2,
				titles: 1,
				played: 6,
				won: 2,
				drawn: 3,
				lost: 1,
				goalsFor: 10,
				goalsAgainst: 6,
				goalDiff: 4,
				points: 9,
			},
			{
				clubId: 1,
				name: "Delta",
				seasons: 2,
				titles: 1,
				played: 6,
				won: 2,
				drawn: 3,
				lost: 1,
				goalsFor: 12,
				goalsAgainst: 10,
				goalDiff: 2,
				points: 9,
			},
			{
				clubId: 2,
				name: "Alfa",
				seasons: 2,
				titles: 0,
				played: 6,
				won: 2,
				drawn: 1,
				lost: 3,
				goalsFor: 6,
				goalsAgainst: 10,
				goalDiff: -4,
				points: 7,
			},
			{
				clubId: 3,
				name: "Charlie",
				seasons: 2,
				titles: 0,
				played: 6,
				won: 1,
				drawn: 3,
				lost: 2,
				goalsFor: 3,
				goalsAgainst: 5,
				goalDiff: -2,
				points: 6,
			},
		]);
	});

	it("empty when no season is completed", () => {
		expect(gameHistory({ clubs, seasons: [], userClubId: 1 })).toEqual({
			seasons: [],
			allTime: [],
		});
	});
});

describe("completedSeasons", () => {
	it("keeps only seasons before the current one, grouped and ordered", () => {
		const rows = [
			...season2.map((x) => ({ ...x, seasonNo: 2 })),
			...season1.map((x) => ({ ...x, seasonNo: 1 })),
			{ ...r(1, 2, 9, 0), seasonNo: 3 },
		];
		const seasons = completedSeasons(rows, 3);
		expect(seasons.map((s) => s.seasonNo)).toEqual([1, 2]);
		expect(seasons[0]?.results).toEqual(season1);
		expect(seasons[1]?.results).toEqual(season2);
		// The running season 3 never reaches the history.
		const h = gameHistory({ clubs, seasons, userClubId: 1 });
		expect(h.seasons.map((s) => s.seasonNo)).toEqual([1, 2]);
		expect(h.allTime.find((a) => a.clubId === 1)?.played).toBe(6);
		expect(completedSeasons(rows, 1)).toEqual([]);
	});
});

describe("gameHistory with the user's league per season", () => {
	it("a season's own clubs replace the default clubs in its table and the all-time one", () => {
		// Season 2 in another league: Delta and two clubs not in season 1.
		const other = [
			{ clubId: 1, name: "Delta" },
			{ clubId: 7, name: "Golf" },
			{ clubId: 8, name: "Hotel" },
		];
		const h = gameHistory({
			clubs,
			seasons: [
				{ seasonNo: 1, results: season1 },
				{
					seasonNo: 2,
					results: [r(1, 7, 1, 0), r(7, 8, 0, 0), r(8, 1, 0, 2)],
					clubs: other,
				},
			],
			userClubId: 1,
		});
		expect(h.seasons.map((s) => [s.seasonNo, s.champion, s.position])).toEqual([
			[1, "Bravo", 2],
			[2, "Delta", 1],
		]);
		const seasonsOf = Object.fromEntries(
			h.allTime.map((a) => [a.name, a.seasons]),
		);
		expect(seasonsOf).toEqual({
			Delta: 2,
			Bravo: 1,
			Charlie: 1,
			Alfa: 1,
			Golf: 1,
			Hotel: 1,
		});
	});
});

describe("completedBefore", () => {
	it("the current season counts from the season end (position 66)", () => {
		expect(CALENDAR.SEASON_END_POSITION).toBe(66);
		expect(completedBefore({ seasonNo: 2, step: 1 })).toBe(2);
		expect(
			completedBefore({ seasonNo: 2, step: CALENDAR.PLAYOFF_POSITIONS.final }),
		).toBe(2);
		expect(
			completedBefore({ seasonNo: 2, step: CALENDAR.SEASON_END_POSITION }),
		).toBe(3);
	});
});

describe("seasonMove", () => {
	// Championship final of season 1: club 3 beats club 5 on penalties.
	const finals: PlayoffFinal[] = [
		{
			seasonNo: 1,
			fixtureId: 1,
			leagueApiId: 40,
			squadSource: "game_playoff",
			round: 3,
			homeClubId: 3,
			awayClubId: 5,
			result: {
				homeGoals: 1,
				awayGoals: 1,
				extraTime: true,
				penalties: { home: 4, away: 3 },
			},
		},
	];
	const move = (clubId: number, position: number, seasonNo = 1) =>
		seasonMove({ seasonNo, leagueApiId: 40, position, clubId, finals });

	it("from the place and the play-off final", () => {
		expect(move(1, 2)).toBe("promoted");
		expect(move(3, 6)).toBe("playoff");
		expect(move(5, 3)).toBeNull();
		expect(move(9, 21)).toBeNull();
		expect(move(9, 22)).toBe("relegated");
	});

	it("a season without play-offs has no moves", () => {
		expect(move(1, 1, 2)).toBeNull();
	});
});

describe("historyMove", () => {
	const finals: PlayoffFinal[] = [
		{
			seasonNo: 1,
			fixtureId: 1,
			leagueApiId: 40,
			squadSource: "game_playoff",
			round: 3,
			homeClubId: 3,
			awayClubId: 5,
			result: { homeGoals: 2, awayGoals: 0, extraTime: false },
		},
	];
	const move = (clubId: number, position: number, seasonNo = 1) =>
		historyMove({ seasonNo, leagueApiId: 40, position, clubId, finals });

	it("labels every move, staying included", () => {
		expect(move(1, 1)).toBe("promoted");
		expect(move(3, 5)).toBe("playoff");
		expect(move(5, 3)).toBe("stayed");
		expect(move(9, 24)).toBe("relegated");
	});

	it("takes the stored move of an evaluated season", () => {
		const at = {
			seasonNo: 1,
			leagueApiId: 875,
			position: 1,
			clubId: 7,
			finals,
		};
		// A reserve team held back in place 1, and one sent down from place 9.
		expect(historyMove({ ...at, stored: { move: null } })).toBe("stayed");
		expect(
			historyMove({ ...at, position: 9, stored: { move: "relegated" } }),
		).toBe("relegated");
	});

	it("takes the place only for an English club without a stored move", () => {
		// He left the club during the season and no evaluated row of it is known.
		const at = { seasonNo: 1, position: 1, clubId: 7, finals };
		expect(historyMove({ ...at, leagueApiId: 41 })).toBe("promoted");
		expect(historyMove({ ...at, leagueApiId: 875 })).toBeNull();
		expect(historyMove({ ...at, leagueApiId: 140 })).toBeNull();
	});

	it("unknown for a season played without play-offs", () => {
		expect(move(1, 1, 2)).toBeNull();
		expect(move(9, 12, 2)).toBeNull();
	});
});

describe("seasonOverview", () => {
	const row = (clubId: number, name: string) => ({
		clubId,
		name,
		position: 1,
		played: 0,
		points: 0,
		goalDiff: 0,
		goalsFor: 0,
	});
	const transition: SeasonTransition = {
		tables: [
			{ leagueApiId: 40, tier: 2, table: [row(1, "Alfa")] },
			{ leagueApiId: 42, tier: 4, table: [row(7, "Golf")] },
		],
		moves: [
			{ clubId: 1, name: "Alfa", from: 40, to: 39, kind: "promoted" },
			{ clubId: 3, name: "Charlie", from: 40, to: 39, kind: "playoff" },
			{ clubId: 4, name: "Delta", from: 40, to: 41, kind: "relegated" },
			{ clubId: 8, name: "Hotel", from: 42, to: 900002, kind: "relegated" },
			{ clubId: 9, name: "India", from: 42, to: 900001, kind: "relegated" },
		],
		nextLeagues: { 39: [1, 3], 40: [5], 41: [4], 900001: [9], 900002: [8] },
		blocked: [],
		dragged: [],
		playoffs: [],
	};

	it("champion and moves of every league", () => {
		const o = seasonOverview(transition, 3, 40);
		expect(o.hasMoves).toBe(true);
		expect(o.leagues[0]).toEqual({
			leagueApiId: 40,
			tier: 2,
			champion: "Alfa",
			promoted: [{ clubId: 1, name: "Alfa" }],
			playoff: [{ clubId: 3, name: "Charlie" }],
			relegated: [{ clubId: 4, name: "Delta", to: 41 }],
			blocked: [],
			dragged: [],
		});
		expect(o.leagues[1]?.playoff).toEqual([]);
		expect(o.leagues[1]?.relegated.map((c) => c.to)).toEqual([900002, 900001]);
	});

	it("the user's next league: where he moved, or the same one", () => {
		expect(seasonOverview(transition, 3, 40).next).toEqual({
			leagueApiId: 39,
			move: "playoff",
		});
		expect(seasonOverview(transition, 8, 42).next).toEqual({
			leagueApiId: 900002,
			move: "relegated",
		});
		expect(seasonOverview(transition, 5, 40).next).toEqual({
			leagueApiId: 40,
			move: "stayed",
		});
	});

	it("a season without moves: champions only", () => {
		const o = seasonOverview({ ...transition, moves: [] }, 5, 40);
		expect(o.hasMoves).toBe(false);
		expect(o.next).toBeNull();
		expect(o.leagues.map((l) => l.champion)).toEqual(["Alfa", "Golf"]);
		expect(o.leagues[0]?.promoted).toEqual([]);
	});
});

describe("seasonTransition", () => {
	it("a season without play-offs: tables only", () => {
		const t = seasonTransition(
			{
				fixtures: [
					{
						fixtureId: 1,
						leagueApiId: 39,
						competitionSeasonId: 1,
						round: 1,
						kickoffAt: new Date(0),
						homeClubId: 1,
						awayClubId: 2,
					},
				],
				results: [{ fixtureId: 1, homeGoals: 0, awayGoals: 1 }],
				playoffs: [],
				tiers: new Map([[39, 1]]),
				clubs: clubs.slice(0, 2),
			},
			1,
		);
		expect(t.tables.map((x) => x.leagueApiId)).toEqual([39]);
		expect(t.tables[0]?.table.map((r) => r.clubId)).toEqual([2, 1]);
		expect(t.moves).toEqual([]);
		expect(t.playoffs).toEqual([]);
	});
});
