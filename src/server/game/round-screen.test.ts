import { describe, expect, it } from "vitest";

import { zonesFor } from "./league-zones";
import { buildRoundScreen, type RoundScreenInput } from "./round-screen";

// 4 clubs, 6 rounds (double round robin), club 1 is the player.
const clubs = [
	{ clubId: 1, name: "Delta" },
	{ clubId: 2, name: "Alfa" },
	{ clubId: 3, name: "Charlie" },
	{ clubId: 4, name: "Bravo" },
];
const pairs: [number, number][] = [
	[1, 2],
	[3, 4],
	[1, 3],
	[4, 2],
	[1, 4],
	[2, 3],
];
const fixtures = pairs.flatMap(([h, a], i) => {
	const round = Math.floor(i / 2) + 1;
	return [
		{
			fixtureId: i + 1,
			round,
			kickoffAt: new Date(Date.UTC(2024, 7, round)),
			homeClubId: h,
			awayClubId: a,
		},
	];
});

const base: RoundScreenInput = {
	clubId: 1,
	competitionSeasonId: 10,
	competitions: [{ competitionSeasonId: 10, leagueApiId: 39, tier: 1 }],
	view: null,
	seasonNo: 1,
	currentRound: 1,
	currentStep: 1,
	totalRounds: 3,
	leagueApiId: 39,
	clubs,
	fixtures,
	results: [],
	goals: [],
	previousSeason: null,
	liveMatch: null,
};

describe("buildRoundScreen", () => {
	it("(a) round 1: no previous round, zero table alphabetical, next match at home", () => {
		const s = buildRoundScreen(base);
		expect(s.previousRound).toBeNull();
		expect(s.standings.table.all.map((r) => r.name)).toEqual([
			"Alfa",
			"Bravo",
			"Charlie",
			"Delta",
		]);
		expect(
			s.standings.table.all.every((r) => r.points === 0 && r.played === 0),
		).toBe(true);
		expect(s.nextMatch).toMatchObject({
			fixtureId: 1,
			opponent: "Alfa",
			home: true,
			round: 1,
		});
		expect(s.clubName).toBe("Delta");
		const away = buildRoundScreen({ ...base, clubId: 2 });
		expect(away.nextMatch).toMatchObject({ opponent: "Delta", home: false });
	});

	it("(b) round 3 with results of rounds 1-2: points and previous round", () => {
		const s = buildRoundScreen({
			...base,
			currentRound: 3,
			currentStep: 3,
			results: [
				{ fixtureId: 1, homeGoals: 2, awayGoals: 0 },
				{ fixtureId: 2, homeGoals: 1, awayGoals: 1 },
				{ fixtureId: 3, homeGoals: 0, awayGoals: 1 },
				{ fixtureId: 4, homeGoals: 3, awayGoals: 0 },
			],
		});
		const pts = Object.fromEntries(
			s.standings.table.all.map((r) => [r.name, r.points]),
		);
		expect(pts).toEqual({ Delta: 3, Alfa: 0, Charlie: 4, Bravo: 4 });
		expect(s.standings.table.all[0]?.name).toBe("Bravo");
		expect(s.previousRound).toEqual({
			round: 2,
			matches: [
				{ home: "Delta", away: "Charlie", homeGoals: 0, awayGoals: 1 },
				{ home: "Bravo", away: "Alfa", homeGoals: 3, awayGoals: 0 },
			],
		});
		expect(s.nextMatch).toMatchObject({ fixtureId: 5, opponent: "Bravo" });
	});

	it("(c) no club match in the current round: next match from later rounds", () => {
		const s = buildRoundScreen({
			...base,
			clubId: 1,
			currentRound: 2,
			currentStep: 2,
			fixtures: fixtures.filter((f) => f.fixtureId !== 3),
		});
		expect(s.nextMatch).toMatchObject({ fixtureId: 5, round: 3 });
	});

	it("(d) after the last round nextMatch is null", () => {
		const s = buildRoundScreen({ ...base, currentRound: 4, currentStep: 4 });
		expect(s.nextMatch).toBeNull();
		expect(s.previousRound?.round).toBe(3);
		expect(s.previousRound?.matches).toEqual([]);
	});

	it("(e) ignores game results whose fixture is not in this season's fixtures", () => {
		const s = buildRoundScreen({
			...base,
			currentRound: 2,
			currentStep: 2,
			results: [{ fixtureId: 999, homeGoals: 5, awayGoals: 0 }],
		});
		expect(
			s.standings.table.all.every((r) => r.points === 0 && r.played === 0),
		).toBe(true);
		expect(s.previousRound?.matches).toEqual([]);
	});

	it("(f) last round with a match: next match in that round, kickoff date kept", () => {
		const s = buildRoundScreen({ ...base, currentRound: 3, currentStep: 3 });
		expect(s.nextMatch).toMatchObject({ fixtureId: 5, round: 3, home: true });
		expect(s.nextMatch?.kickoffAt).toEqual(new Date(Date.UTC(2024, 7, 3)));
		expect(s.clubId).toBe(1);
	});
});

describe("aiFinished", () => {
	// Round 1 written (fixture 1: Delta 2-1 Alfa), the game is in round 2.
	const afterRound1: RoundScreenInput = {
		...base,
		currentRound: 2,
		currentStep: 2,
		results: [
			{ fixtureId: 1, homeGoals: 2, awayGoals: 1 },
			{ fixtureId: 2, homeGoals: 0, awayGoals: 0 },
		],
		liveMatch: {
			status: "finished",
			seasonNo: 1,
			round: 1,
			fixtureId: 1,
			changes: [
				{ minute: 20, by: "player", kind: "sub", out: 11, in: 12 },
				{ minute: 37, by: "ai", kind: "takeover" },
			],
			result: { homeGoals: 2, awayGoals: 1 },
		},
	};

	it("finished previous round with a takeover: clubs, score and takeover minute", () => {
		expect(buildRoundScreen(afterRound1).aiFinished).toEqual({
			home: "Delta",
			away: "Alfa",
			score: { home: 2, away: 1 },
			fromMinute: 37,
		});
	});

	it("null without a takeover, for a live match, for an older round and without a row", () => {
		const live = afterRound1.liveMatch;
		if (!live) throw new Error("fixture");
		const variants: RoundScreenInput[] = [
			{ ...afterRound1, liveMatch: { ...live, changes: [] } },
			{ ...afterRound1, liveMatch: { ...live, status: "live", round: 2 } },
			{ ...afterRound1, liveMatch: { ...live, status: "live" } },
			{ ...afterRound1, currentRound: 3, currentStep: 3 },
			{ ...afterRound1, liveMatch: null },
		];
		for (const v of variants) expect(buildRoundScreen(v).aiFinished).toBeNull();
	});

	// Season 1 ended with the AI playing out the last round (fixture 5: Delta 1-3 Bravo); the
	// game is in round 1 of season 2 and its results hold season 2 only (none yet).
	const seasonTurn: RoundScreenInput = {
		...base,
		seasonNo: 2,
		currentRound: 1,
		currentStep: 1,
		results: [],
		liveMatch: {
			status: "finished",
			seasonNo: 1,
			// The last world step of season 1.
			round: 46,
			fixtureId: 5,
			changes: [{ minute: 60, by: "ai", kind: "takeover" }],
			result: { homeGoals: 1, awayGoals: 3 },
		},
	};

	it("round 1 of season 2: the last round of season 1, score from the live row", () => {
		const s = buildRoundScreen(seasonTurn);
		expect(s.aiFinished).toEqual({
			home: "Delta",
			away: "Bravo",
			score: { home: 1, away: 3 },
			fromMinute: 60,
		});
		expect(s.previousRound).toBeNull();
	});

	it("null in round 2 of season 2, for the same round of the same season and in season 1", () => {
		const live = seasonTurn.liveMatch;
		if (!live) throw new Error("fixture");
		const variants: RoundScreenInput[] = [
			{ ...seasonTurn, currentRound: 2, currentStep: 2 },
			{ ...seasonTurn, liveMatch: { ...live, seasonNo: 2 } },
			{ ...seasonTurn, seasonNo: 1, liveMatch: { ...live, seasonNo: 0 } },
			{ ...seasonTurn, liveMatch: { ...live, result: null } },
		];
		for (const v of variants) expect(buildRoundScreen(v).aiFinished).toBeNull();
	});
});

describe("buildRoundScreen lastSeason", () => {
	// Season 1 by fixture: Bravo 5, Delta 4, Charlie 4, Alfa 3 (as in season-summary.test.ts).
	const season1 = [
		{ fixtureId: 1, homeGoals: 2, awayGoals: 0 },
		{ fixtureId: 2, homeGoals: 1, awayGoals: 1 },
		{ fixtureId: 3, homeGoals: 0, awayGoals: 1 },
		{ fixtureId: 4, homeGoals: 3, awayGoals: 0 },
		{ fixtureId: 5, homeGoals: 2, awayGoals: 2 },
		{ fixtureId: 6, homeGoals: 1, awayGoals: 0 },
	];
	const turn: RoundScreenInput = {
		...base,
		seasonNo: 2,
		currentRound: 1,
		currentStep: 1,
		previousSeason: {
			clubs,
			results: season1.map(({ fixtureId, ...r }) => {
				const f = fixtures.find((x) => x.fixtureId === fixtureId);
				if (!f) throw new Error(`no fixture ${fixtureId}`);
				return { ...r, homeClubId: f.homeClubId, awayClubId: f.awayClubId };
			}),
		},
	};

	it("round 1 of season 2 before its matches: champion and the user's position", () => {
		const s = buildRoundScreen(turn);
		expect(s.seasonNo).toBe(2);
		expect(s.lastSeason).toEqual({
			seasonNo: 1,
			champion: "Bravo",
			position: 2,
		});
	});

	it("null once a current-season result exists, in later rounds and in season 1", () => {
		const variants: RoundScreenInput[] = [
			{ ...turn, results: [{ fixtureId: 1, homeGoals: 0, awayGoals: 0 }] },
			{ ...turn, currentRound: 2, currentStep: 2 },
			{ ...turn, seasonNo: 1 },
		];
		for (const v of variants) expect(buildRoundScreen(v).lastSeason).toBeNull();
		expect(buildRoundScreen(base).seasonNo).toBe(1);
	});
});

describe("buildRoundScreen w kroku swiata (career-world-l2 p3)", () => {
	it("pauza ligi gracza: krok 3, ale kolejka ligi 2 i nastepny mecz z kolejki 2", () => {
		const s = buildRoundScreen({
			...base,
			currentStep: 3,
			currentRound: 2,
			results: [
				{ fixtureId: 1, homeGoals: 2, awayGoals: 1 },
				{ fixtureId: 2, homeGoals: 0, awayGoals: 0 },
			],
		});
		expect(s.round).toBe(2);
		expect(s.nextMatch?.round).toBe(2);
		expect(s.previousRound?.round).toBe(1);
		expect(s.previousRound?.matches).toHaveLength(2);
	});
});

describe("buildRoundScreen: zakladki lig swiata (career-world-l2 p4)", () => {
	// The user's league (PL, 39, 4 clubs above) and another league of the world: 4 clubs of
	// League Two (42), 6 rounds, so it plays round r in step ceil(r * 46 / 6).
	const otherClubs = [
		{ clubId: 11, name: "Kilo" },
		{ clubId: 12, name: "Lima" },
		{ clubId: 13, name: "Mike" },
		{ clubId: 14, name: "November" },
	];
	const otherPairs: [number, number][] = [
		[11, 12],
		[13, 14],
		[11, 13],
		[14, 12],
		[11, 14],
		[12, 13],
		[12, 11],
		[14, 13],
		[13, 11],
		[12, 14],
		[14, 11],
		[13, 12],
	];
	const otherFixtures = otherPairs.map(([h, a], i) => ({
		fixtureId: 100 + i,
		round: Math.floor(i / 2) + 1,
		kickoffAt: new Date(Date.UTC(2024, 7, i + 1)),
		homeClubId: h,
		awayClubId: a,
	}));
	const competitions = [
		{ competitionSeasonId: 10, leagueApiId: 39, tier: 1 },
		{ competitionSeasonId: 40, leagueApiId: 42, tier: 4 },
	];
	// Step 17: League Two has played rounds 1-2 (steps 8, 16), its round 3 is in step 23.
	const world: RoundScreenInput = {
		...base,
		competitions,
		currentStep: 17,
		currentRound: 2,
		results: [
			{ fixtureId: 1, homeGoals: 2, awayGoals: 0 },
			{ fixtureId: 2, homeGoals: 1, awayGoals: 1 },
		],
	};
	const view = {
		competitionSeasonId: 40,
		leagueApiId: 42,
		totalRounds: 6,
		clubs: otherClubs,
		fixtures: otherFixtures,
		results: [
			{ fixtureId: 100, homeGoals: 3, awayGoals: 0 },
			{ fixtureId: 101, homeGoals: 0, awayGoals: 1 },
			{ fixtureId: 102, homeGoals: 2, awayGoals: 2 },
			{ fixtureId: 103, homeGoals: 1, awayGoals: 0 },
		],
		goals: [],
	};

	it("liga gracza: zakladki z wlasna, podswietlony klub gracza, strefy PL", () => {
		const s = buildRoundScreen(world);
		expect(s.tabs).toEqual([
			{ ...competitions[0], own: true },
			{ ...competitions[1], own: false },
		]);
		expect(s.league).toEqual({
			competitionSeasonId: 10,
			leagueApiId: 39,
			own: true,
		});
		expect(s.highlightClubId).toBe(1);
		expect(s.zones).toEqual(zonesFor(39, 4));
		expect(s.standings.table.all.map((r) => r.clubId).sort()).toEqual([
			1, 2, 3, 4,
		]);
		expect(s.previousRound?.round).toBe(1);
	});

	it("inna liga: jej tabela, strefy, ostatnia rozegrana kolejka, bez podswietlenia", () => {
		const s = buildRoundScreen({ ...world, view });
		expect(s.league).toEqual({
			competitionSeasonId: 40,
			leagueApiId: 42,
			own: false,
		});
		expect(s.highlightClubId).toBeNull();
		expect(s.zones).toEqual(zonesFor(42, 4));
		expect(s.zones).not.toEqual(zonesFor(39, 4));
		const pts = Object.fromEntries(
			s.standings.table.all.map((r) => [r.name, r.points]),
		);
		expect(pts).toEqual({ Kilo: 4, Lima: 0, Mike: 1, November: 6 });
		// Round 2 of League Two (step 16) is its last one before step 17.
		expect(s.previousRound).toEqual({
			round: 2,
			matches: [
				{ home: "Kilo", away: "Mike", homeGoals: 2, awayGoals: 2 },
				{ home: "November", away: "Lima", homeGoals: 1, awayGoals: 0 },
			],
		});
		// The user's own tile stays: his club, his round and his next match.
		expect(s.clubName).toBe("Delta");
		expect(s.round).toBe(2);
		expect(s.nextMatch).toMatchObject({ fixtureId: 3, opponent: "Charlie" });
		expect(s.tabs.find((x) => x.own)?.competitionSeasonId).toBe(10);
	});

	it("inna liga w kroku 1: brak poprzedniej kolejki, tabela zerowa", () => {
		const s = buildRoundScreen({
			...base,
			competitions,
			view: { ...view, results: [] },
		});
		expect(s.previousRound).toBeNull();
		expect(s.standings.table.all.every((r) => r.played === 0)).toBe(true);
		expect(s.standings.table.all).toHaveLength(4);
	});
});
