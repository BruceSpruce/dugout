import { describe, expect, it } from "vitest";

import {
	achievements,
	bestLeaguePlace,
	bestPointsWin,
	biggestDefeat,
	biggestWin,
	type ClubMatchRow,
	type LedgerRow,
	longestRuns,
	matchOutcomes,
	type PlayerRow,
	type SeasonRow,
	topPlayers,
} from "./coach-dashboard";

let fx = 0;
const match = (
	seasonNo: number,
	step: number,
	goalsFor: number,
	goalsAgainst: number,
	over: Partial<ClubMatchRow> = {},
): ClubMatchRow => ({
	seasonNo,
	step,
	fixtureId: ++fx,
	goalsFor,
	goalsAgainst,
	opponentClubId: 1,
	opponentName: "Opp",
	stage: "league",
	...over,
});

const season = (
	seasonNo: number,
	over: Partial<SeasonRow> = {},
): SeasonRow => ({
	seasonNo,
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
			{ id: "title", seasonNo: 1 },
			{ id: "promotion", seasonNo: 1 },
			{ id: "boardGoal", seasonNo: 1 },
			{ id: "survival", seasonNo: 2 },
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
