import { describe, expect, it } from "vitest";

import {
	achievements,
	assembleCoachDashboard,
	bestLeaguePlace,
	bestPointsWin,
	biggestDefeat,
	biggestWin,
	type ClubMatchRow,
	type CoachRow,
	coachCupWins,
	cupWinsOf,
	type LedgerRow,
	longestRuns,
	matchOutcomes,
	type PlayerRow,
	type SeasonRow,
	topPlayers,
} from "./coach-dashboard";
import type { CupFinal } from "./cup";
import type { CupTie, TieSide } from "./cup-records";
import { seasonYearOf } from "./development";

let fx = 0;
const match = (
	seasonNo: number,
	step: number,
	goalsFor: number,
	goalsAgainst: number,
	over: Partial<ClubMatchRow> = {},
): ClubMatchRow => ({
	seasonNo,
	clubId: 3,
	step,
	fixtureId: ++fx,
	goalsFor,
	goalsAgainst,
	opponentClubId: 1,
	opponentName: "Opp",
	stage: "league",
	cup: over.stage === "cup" ? 48 : null,
	...over,
});

const season = (
	seasonNo: number,
	over: Partial<SeasonRow> = {},
): SeasonRow => ({
	seasonNo,
	coachId: 7,
	coachName: "",
	leagueApiId: 39,
	tier: 1,
	competitionName: "L",
	finalPlace: 8,
	outcome: "failed",
	move: null,
	goal: "midTable",
	...over,
});

const ledger = (over: Partial<LedgerRow>): LedgerRow => ({
	seasonNo: 1,
	step: 1,
	fixtureId: ++fx,
	expected: 0.3,
	score: 1,
	delta: 1,
	opponentClubId: 1,
	opponentName: "Opp",
	...over,
});

/** A cup final of `seasonNo` between clubs 3 (home) and 4. */
const cupFinal = (
	seasonNo: number,
	result: CupFinal["result"],
	over: Partial<CupFinal> = {},
): CupFinal => ({
	cup: 48,
	seasonNo,
	fixtureId: ++fx,
	home: { clubId: 3, name: "Club" },
	away: { clubId: 4, name: "Other" },
	homeLeagueApiId: null,
	awayLeagueApiId: null,
	result,
	...over,
});

const results = (rs: [number, number][], seasonNo = 1, from = 1) =>
	rs.map(([f, a], i) => match(seasonNo, from + i, f, a));

describe("matchOutcomes", () => {
	it("sorts by time and treats equal goals as a draw", () => {
		const o = matchOutcomes([
			match(1, 5, 1, 1, { stage: "playoff" }),
			match(1, 2, 2, 0),
			match(1, 3, 0, 3),
		]);
		expect(o.map((x) => x.result)).toEqual(["W", "L", "D"]);
	});
	it("empty", () => {
		expect(matchOutcomes([])).toEqual([]);
	});
});

describe("longestRuns", () => {
	it("empty input has no runs", () => {
		expect(longestRuns([])).toEqual({ unbeaten: null, wins: null });
	});
	it("only defeats: no runs", () => {
		const r = longestRuns(matchOutcomes(results([[0, 1]])));
		expect(r).toEqual({ unbeaten: null, wins: null });
	});
	it("runs cross a season boundary, season of the end", () => {
		const rows = [
			...results(
				[
					[1, 0],
					[1, 1],
					[2, 0],
				],
				1,
				44,
			),
			...results(
				[
					[1, 0],
					[0, 1],
				],
				2,
				1,
			),
		];
		const r = longestRuns(matchOutcomes(rows));
		expect(r.unbeaten).toEqual({ length: 4, endSeasonNo: 2 });
		expect(r.wins).toEqual({ length: 2, endSeasonNo: 2 });
	});
	it("a draw breaks the wins but not the unbeaten run", () => {
		const r = longestRuns(
			matchOutcomes(
				results([
					[1, 0],
					[1, 1],
					[1, 0],
				]),
			),
		);
		expect(r.unbeaten?.length).toBe(3);
		expect(r.wins?.length).toBe(1);
	});
	it("equal lengths: the earliest run", () => {
		const rows = [
			...results(
				[
					[1, 0],
					[1, 0],
					[0, 1],
				],
				1,
				1,
			),
			...results(
				[
					[1, 0],
					[1, 0],
					[0, 1],
				],
				2,
				1,
			),
		];
		expect(longestRuns(matchOutcomes(rows)).wins).toEqual({
			length: 2,
			endSeasonNo: 1,
		});
	});
	it("a draw after extra time (equal goals) is a draw", () => {
		const rows = [match(1, 1, 2, 2, { stage: "playoff" }), match(1, 2, 0, 1)];
		const r = longestRuns(matchOutcomes(rows));
		expect(r.unbeaten?.length).toBe(1);
		expect(r.wins).toBeNull();
	});
});

describe("biggestWin / biggestDefeat", () => {
	it("null without wins or defeats", () => {
		expect(biggestWin([])).toBeNull();
		expect(biggestDefeat([match(1, 1, 1, 1), match(1, 2, 2, 0)])).toBeNull();
		expect(biggestWin([match(1, 1, 0, 2)])).toBeNull();
	});
	it("largest difference", () => {
		const big = match(1, 3, 5, 1);
		expect(biggestWin([match(1, 1, 2, 0), big, match(1, 2, 3, 1)])).toBe(big);
	});
	it("same difference: more goals scored, then the earliest", () => {
		const a = match(1, 1, 2, 0);
		const b = match(1, 2, 3, 1);
		const c = match(1, 3, 3, 1);
		expect(biggestWin([a, c, b])).toBe(b);
	});
	it("defeat: same difference, more goals conceded, then the earliest", () => {
		const a = match(1, 1, 0, 2);
		const b = match(1, 2, 1, 3);
		const c = match(2, 1, 1, 3);
		expect(biggestDefeat([c, a, b])).toBe(b);
		expect(biggestDefeat([match(1, 9, 0, 1), match(1, 4, 1, 2)])?.step).toBe(4);
	});
});

describe("bestPointsWin", () => {
	it("score 1, expected under 0.5, max delta", () => {
		const best = ledger({ expected: 0.2, delta: 1.5 });
		const rows = [
			ledger({ expected: 0.4, delta: 1 }),
			best,
			ledger({ expected: 0.1, score: 0.75, delta: 3 }),
			ledger({ expected: 0.5, delta: 9 }),
			ledger({ expected: 0.1, score: 0.5, delta: 9 }),
		];
		expect(bestPointsWin(rows)).toBe(best);
	});
	it("none qualifies or empty", () => {
		expect(bestPointsWin([])).toBeNull();
		expect(bestPointsWin([ledger({ expected: 0.7 })])).toBeNull();
	});
});

describe("bestLeaguePlace", () => {
	it("lowest tier, then place; unfinished ignored", () => {
		const best = season(3, { tier: 2, finalPlace: 4 });
		expect(
			bestLeaguePlace([
				season(1, { tier: 3, finalPlace: 1 }),
				season(2, { tier: 2, finalPlace: 7 }),
				best,
				season(4, { tier: 1, finalPlace: null }),
			]),
		).toBe(best);
	});
	it("none", () => {
		expect(bestLeaguePlace([])).toBeNull();
		expect(bestLeaguePlace([season(1, { finalPlace: null })])).toBeNull();
	});
});

describe("topPlayers", () => {
	const p = (
		playerId: number,
		name: string,
		apps: number,
		avgTenths: number,
	): PlayerRow => ({ playerId, name, apps, avgTenths, goals: 0, assists: 0 });
	it("threshold 10, top 5, ties by apps then name", () => {
		const rows = [
			p(1, "Z", 9, 90),
			p(2, "B", 10, 70),
			p(3, "A", 10, 70),
			p(4, "C", 20, 70),
			p(5, "D", 10, 71),
			p(6, "E", 10, 60),
			p(7, "F", 10, 50),
		];
		expect(topPlayers(rows).map((x) => x.name)).toEqual([
			"D",
			"C",
			"A",
			"B",
			"E",
		]);
	});
	it("empty", () => {
		expect(topPlayers([])).toEqual([]);
	});
});

describe("achievements", () => {
	const none = { matches: [], bestRank: null, bestRankSeason: null };
	it("empty input", () => {
		expect(achievements({ ...none, seasons: [] })).toEqual([]);
	});
	it("pool club: title and promotion, then survival evaluated in season 2", () => {
		const r = achievements({
			...none,
			seasons: [
				season(1, {
					leagueApiId: 900001,
					tier: 5,
					finalPlace: 1,
					move: "promoted",
					outcome: "met",
				}),
				season(2, { tier: 4, outcome: "failed" }),
			],
		});
		expect(r).toEqual([
			{
				id: "title",
				seasonNo: 1,
				leagueApiId: 900001,
				competitionName: "L",
			},
			{
				id: "promotion",
				seasonNo: 1,
				leagueApiId: 900001,
				competitionName: "L",
			},
			{ id: "boardGoal", seasonNo: 1 },
			{ id: "survival", seasonNo: 2, leagueApiId: 39, competitionName: "L" },
		]);
	});
	it("an unevaluated next season is not a survival", () => {
		const r = achievements({
			...none,
			seasons: [
				season(1, { move: "playoff", outcome: "exceeded", finalPlace: 3 }),
				season(2, { outcome: null, finalPlace: null }),
			],
		});
		expect(r.map((a) => a.id)).toEqual(["playoffPromotion", "boardGoal"]);
	});
	it("relegation after promotion is not a survival", () => {
		const r = achievements({
			...none,
			seasons: [
				season(1, { move: "promoted", finalPlace: 2 }),
				season(2, { move: "relegated", finalPlace: 20 }),
			],
		});
		expect(r.map((a) => a.id)).toEqual(["promotion"]);
	});
	it("runs and top 10 come with their season and value, in order", () => {
		const rows = [
			...results(
				Array.from({ length: 10 }, () => [1, 0] as [number, number]),
				2,
			),
		];
		const r = achievements({
			matches: rows,
			seasons: [season(2, { outcome: "met" })],
			bestRank: 7,
			bestRankSeason: 1,
		});
		expect(r).toEqual([
			{ id: "top10", seasonNo: 1, value: 7 },
			{ id: "boardGoal", seasonNo: 2 },
			{ id: "unbeaten10", seasonNo: 2, value: 10 },
			{ id: "wins5", seasonNo: 2, value: 10 },
		]);
	});
	it("a League Cup comes with its season and club, after title and promotions (league-cup p4)", () => {
		const r = achievements({
			...none,
			seasons: [
				season(1, { finalPlace: 1, move: "promoted", outcome: "met" }),
				season(2, { move: null, outcome: "met", finalPlace: 10 }),
			],
			cupWins: [
				{ cup: 48, seasonNo: 2, clubId: 3, name: "Club" },
				{ cup: 48, seasonNo: 1, clubId: 3, name: "Club" },
				{ cup: 45, seasonNo: 2, clubId: 3, name: "Club" },
			],
		});
		expect(r.map((a) => [a.seasonNo, a.id])).toEqual([
			[1, "title"],
			[1, "promotion"],
			[1, "leagueCup"],
			[1, "boardGoal"],
			[2, "leagueCup"],
			[2, "faCup"],
			[2, "survival"],
			[2, "boardGoal"],
		]);
		expect(r.find((a) => a.id === "leagueCup")).toEqual({
			id: "leagueCup",
			seasonNo: 1,
			club: { clubId: 3, name: "Club" },
		});
	});
	it("a Copa del Rey is an achievement beside the English cups (copa-del-rey p2)", () => {
		const r = achievements({
			...none,
			seasons: [],
			cupWins: [
				{ cup: 143, seasonNo: 1, clubId: 3, name: "Club" },
				{ cup: 45, seasonNo: 1, clubId: 4, name: "Other" },
			],
		});
		expect(r).toEqual([
			{ id: "faCup", seasonNo: 1, club: { clubId: 4, name: "Other" } },
			{ id: "copaDelRey", seasonNo: 1, club: { clubId: 3, name: "Club" } },
		]);
	});
	it("the super cups are achievements after the cups (super-cups p1)", () => {
		const r = achievements({
			...none,
			seasons: [],
			cupWins: [556, 528, 143].map((cup) => ({
				cup: cup as 143 | 528 | 556,
				seasonNo: 1,
				clubId: 3,
				name: "Club",
			})),
		});
		expect(r.map((a) => a.id)).toEqual([
			"copaDelRey",
			"communityShield",
			"supercopa",
		]);
	});
	it("short runs and rank 11 give nothing", () => {
		const r = achievements({
			matches: results(
				Array.from({ length: 9 }, () => [1, 0] as [number, number]),
			),
			seasons: [],
			bestRank: 11,
			bestRankSeason: 1,
		});
		expect(r).toEqual([{ id: "wins5", seasonNo: 1, value: 9 }]);
	});
});

describe("coachCupWins", () => {
	it("keeps the finals in which the coach led the winner, whichever club he holds now", () => {
		const won = cupFinal(1, {
			homeGoals: 2,
			awayGoals: 1,
			extraTime: false,
			homePens: null,
			awayPens: null,
		});
		const lost = cupFinal(2, {
			homeGoals: 0,
			awayGoals: 1,
			extraTime: false,
			homePens: null,
			awayPens: null,
		});
		const other = cupFinal(3, {
			homeGoals: 1,
			awayGoals: 0,
			extraTime: false,
			homePens: null,
			awayPens: null,
		});
		const rows = [
			// Club 3 (home) won season 1 with him.
			match(1, 43, 2, 1, { stage: "cup", fixtureId: won.fixtureId }),
			// He led club 3 (home) in the season-2 final, which club 4 won.
			match(2, 43, 0, 1, { stage: "cup", fixtureId: lost.fixtureId }),
		];
		// Season 3: club 3 won without him (no row of his).
		expect(coachCupWins([other, lost, won], rows)).toEqual([
			{ cup: 48, seasonNo: 1, clubId: 3, name: "Club" },
		]);
		// Season 2 as the away coach (club 4) is a win.
		const away = [
			match(2, 43, 1, 0, {
				stage: "cup",
				fixtureId: lost.fixtureId,
				clubId: 4,
			}),
		];
		expect(coachCupWins([lost], away)).toEqual([
			{ cup: 48, seasonNo: 2, clubId: 4, name: "Other" },
		]);
		expect(coachCupWins([won], [])).toEqual([]);
	});
});

describe("cupWinsOf", () => {
	it("keeps the played finals won by the club, by goals or the shootout, in season order", () => {
		const finals = [
			cupFinal(3, {
				homeGoals: 1,
				awayGoals: 1,
				extraTime: true,
				homePens: 2,
				awayPens: 4,
			}),
			cupFinal(2, {
				homeGoals: 0,
				awayGoals: 0,
				extraTime: true,
				homePens: 5,
				awayPens: 3,
			}),
			cupFinal(1, {
				homeGoals: 1,
				awayGoals: 2,
				extraTime: false,
				homePens: null,
				awayPens: null,
			}),
			cupFinal(4, null),
			cupFinal(5, {
				homeGoals: 2,
				awayGoals: 0,
				extraTime: false,
				homePens: null,
				awayPens: null,
			}),
		];
		expect(cupWinsOf(finals, 3)).toEqual([
			{ cup: 48, seasonNo: 2, clubId: 3, name: "Club" },
			{ cup: 48, seasonNo: 5, clubId: 3, name: "Club" },
		]);
		expect(cupWinsOf(finals, 4).map((w) => [w.seasonNo, w.name])).toEqual([
			[1, "Other"],
			[3, "Other"],
		]);
		expect(cupWinsOf(finals, 9)).toEqual([]);
	});
});

const coachRow = (over: Partial<CoachRow> = {}): CoachRow => ({
	coachId: 7,
	name: "",
	isHuman: false,
	nationality: "England",
	birthDate: "1980-03-01",
	clubId: 3,
	clubName: "Club",
	clubCode: null,
	clubLogoUrl: null,
	points: 120,
	rank: 12,
	prevRank: 15,
	bestRank: 9,
	bestRankSeason: 1,
	seasonNo: 2,
	seeded: true,
	league: { competitionSeasonId: 5, name: "L", leagueApiId: 39, tier: 1 },
	...over,
});

describe("assembleCoachDashboard", () => {
	it("puts the sections together", () => {
		const matches = [match(1, 2, 3, 0), match(1, 1, 0, 2), match(2, 1, 1, 1)];
		const d = assembleCoachDashboard({
			coach: coachRow(),
			table: null,
			goal: null,
			matches,
			ledger: [ledger({ fixtureId: 1, delta: 2 }), ledger({ delta: 5 })],
			seasons: [
				season(2, { finalPlace: null, outcome: null }),
				season(1, { finalPlace: 1, move: "promoted", outcome: "met" }),
			],
			players: [
				{
					playerId: 1,
					name: "A",
					apps: 12,
					avgTenths: 70,
					goals: 1,
					assists: 2,
				},
				{
					playerId: 2,
					name: "B",
					apps: 9,
					avgTenths: 80,
					goals: 0,
					assists: 0,
				},
			],
		});
		expect(d.status.rankChange).toBe(3);
		expect(d.status.name).toBe("");
		expect(d.status.nationality).toBe("England");
		// born 1980-03-01, season 2 = POOL_SEASON + 1
		expect(d.status.age).toBe(seasonYearOf(2) - 1980);
		expect(d.status.coachEffect).not.toBe(0);
		expect(d.ranking).toEqual({
			points: 120,
			rank: 12,
			bestRank: 9,
			bestRankSeason: 1,
		});
		expect(d.matchCount).toBe(3);
		expect(d.biggestWin?.goalsFor).toBe(3);
		expect(d.biggestDefeat?.goalsAgainst).toBe(2);
		expect(d.bestPointsWin?.delta).toBe(5);
		expect(d.topPlayers.map((p) => p.name)).toEqual(["A"]);
		expect(d.bestLeaguePlace?.seasonNo).toBe(1);
		expect(d.seasons.map((s) => s.seasonNo)).toEqual([1, 2]);
		expect(d.achievements.map((a) => a.id)).toEqual([
			"title",
			"promotion",
			"boardGoal",
			"top10",
		]);
	});
	it("counts cup matches like play-off matches and shows the cup won by the club", () => {
		const final = cupFinal(1, {
			homeGoals: 1,
			awayGoals: 1,
			extraTime: true,
			homePens: 4,
			awayPens: 2,
		});
		const d = assembleCoachDashboard({
			coach: coachRow({ bestRank: null, bestRankSeason: null }),
			table: null,
			goal: null,
			matches: [
				match(1, 2, 1, 0),
				match(1, 3, 5, 0, { stage: "cup" }),
				match(1, 43, 1, 1, { stage: "cup", fixtureId: final.fixtureId }),
			],
			ledger: [],
			seasons: [season(1)],
			players: [],
			cupFinals: [final],
		});
		expect(d.matchCount).toBe(3);
		expect(d.biggestWin?.goalsFor).toBe(5);
		expect(d.achievements).toEqual([
			{ id: "leagueCup", seasonNo: 1, club: { clubId: 3, name: "Club" } },
		]);
	});
	it("an unemployed coach: no club, no league, his record and cups from his former club", () => {
		const final = cupFinal(1, {
			homeGoals: 2,
			awayGoals: 0,
			extraTime: false,
			homePens: null,
			awayPens: null,
		});
		const d = assembleCoachDashboard({
			coach: coachRow({
				clubId: null,
				clubName: null,
				league: null,
				bestRank: null,
				bestRankSeason: null,
			}),
			table: null,
			goal: null,
			matches: [
				match(1, 2, 4, 0),
				match(1, 43, 2, 0, { stage: "cup", fixtureId: final.fixtureId }),
			],
			ledger: [ledger({ delta: 3 })],
			seasons: [season(1, { finalPlace: 5, outcome: "met" })],
			players: [],
			cupFinals: [final],
		});
		expect(d.status.club).toBeNull();
		expect(d.status.league).toBeNull();
		// Without a league the effect is shown at the pool tier, like a club without a league.
		expect(d.status.coachEffect).not.toBeNaN();
		expect(d.matchCount).toBe(2);
		expect(d.biggestWin?.goalsFor).toBe(4);
		expect(d.bestPointsWin?.delta).toBe(3);
		expect(d.achievements.map((a) => a.id)).toEqual(["leagueCup", "boardGoal"]);
		expect(d.achievements[0]).toMatchObject({
			club: { clubId: 3, name: "Club" },
		});
	});

	it("keeps only the cup records of this coach", () => {
		const side = (
			clubId: number,
			tier: number,
			coachId: number | null,
		): TieSide => ({
			clubId,
			name: `Club ${clubId}`,
			tier,
			leagueApiId: 38 + tier,
			coach: coachId === null ? null : { coachId, name: `Coach ${coachId}` },
			expected: null,
		});
		const tie = (fixtureId: number, home: TieSide, away: TieSide): CupTie => ({
			seasonNo: 1,
			cup: 45,
			round: 3,
			fixtureId,
			home,
			away,
			homeGoals: 2,
			awayGoals: 0,
			extraTime: false,
		});
		const base = {
			coach: coachRow(),
			table: null,
			goal: null,
			matches: [],
			ledger: [],
			seasons: [season(1)],
			players: [],
		};
		const d = assembleCoachDashboard({
			...base,
			cupTies: [
				tie(1, side(3, 3, 7), side(10, 1, 20)), // coach 7 beats a tier 1 club
				tie(2, side(4, 3, 8), side(11, 1, 21)), // another coach's upset
			],
		});
		expect(d.cupRecords.upsets.map((u) => u.fixtureId)).toEqual([1]);
		expect(d.cupRecords.upsets[0]?.loser.clubId).toBe(10);
		expect(d.cupRecords.runs.every((r) => r.coach?.coachId === 7)).toBe(true);
		expect(d.cupRecords.runs.length).toBeGreaterThan(0);
		expect(assembleCoachDashboard(base).cupRecords).toEqual({
			upsets: [],
			runs: [],
		});
	});

	it("shows the career spells of a moved coach, in order, with how each ended", () => {
		const d = assembleCoachDashboard({
			coach: coachRow({ clubId: 4, clubName: "Gamma" }),
			table: null,
			goal: null,
			matches: [],
			ledger: [],
			seasons: [],
			players: [],
			spells: [
				{
					coachId: 1,
					coachName: "A",
					clubId: 4,
					clubName: "Gamma",
					fromSeason: 2,
					fromPosition: 1,
					toSeason: null,
					toPosition: null,
					endReason: null,
				},
				{
					coachId: 1,
					coachName: "A",
					clubId: 3,
					clubName: "Club",
					fromSeason: 1,
					fromPosition: 1,
					toSeason: 1,
					toPosition: 25,
					endReason: "poached",
				},
			],
		});
		expect(d.spells).toEqual([
			{
				clubId: 3,
				name: "Club",
				fromSeason: 1,
				toSeason: 1,
				endReason: "poached",
			},
			{
				clubId: 4,
				name: "Gamma",
				fromSeason: 2,
				toSeason: null,
				endReason: null,
			},
		]);
	});

	it("a coach of a background league: points, no place, no best place and no achievement for it", () => {
		const d = assembleCoachDashboard({
			coach: coachRow({
				points: 3800,
				rank: null,
				prevRank: null,
				bestRank: null,
				bestRankSeason: null,
			}),
			table: null,
			goal: null,
			matches: [],
			ledger: [],
			seasons: [],
			players: [],
		});
		expect(d.status).toMatchObject({ points: 3800, rank: null, rankChange: 0 });
		expect(d.ranking).toEqual({
			points: 3800,
			rank: null,
			bestRank: null,
			bestRankSeason: null,
		});
		expect(d.achievements).toEqual([]);
	});

	it("empty data and a career without start points", () => {
		const d = assembleCoachDashboard({
			coach: coachRow({
				seeded: false,
				rank: null,
				prevRank: null,
				bestRank: null,
				bestRankSeason: null,
				league: null,
			}),
			table: null,
			goal: null,
			matches: [],
			ledger: [],
			seasons: [],
			players: [],
		});
		expect(d.status.rankChange).toBe(0);
		expect(d.status.coachEffect).toBe(0);
		expect(d.matchCount).toBe(0);
		expect(d.biggestWin).toBeNull();
		expect(d.biggestDefeat).toBeNull();
		expect(d.bestPointsWin).toBeNull();
		expect(d.bestLeaguePlace).toBeNull();
		expect(d.topPlayers).toEqual([]);
		expect(d.achievements).toEqual([]);
		expect(d.seasons).toEqual([]);
	});
});
