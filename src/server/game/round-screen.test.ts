import { describe, expect, it } from "vitest";

import {
	CALENDAR,
	COMMUNITY_SHIELD_ID,
	COPA_DEL_REY_ID,
	type CupId,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
	SUPERCOPA_ID,
	WORLD_STEPS,
} from "~/engine/world-calendar";
import { drawKey } from "./inbox-model";
import { zonesFor } from "./league-zones";
import {
	buildRoundScreen,
	type RoundScreenInput,
	screenCupOf,
} from "./round-screen";

const P = CALENDAR.PLAYOFF_POSITIONS;
const END = CALENDAR.SEASON_END_POSITION;
/** The last league position (league step 46). */
const LAST = CALENDAR.positionOfLeagueStep(WORLD_STEPS);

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
	coach: { coachId: 7, name: "Jan Trener" },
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
	playoffs: [],
	playoffClubs: [],
	previousPlayoffRound: 0,
	cupMatches: [],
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
		expect(s.coach).toEqual({ coachId: 7, name: "Jan Trener" });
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
		const posOf = (id: number) =>
			s.standings.table.all.find((r) => r.clubId === id)?.position ?? null;
		expect(posOf(4)).toBe(1);
		expect(s.previousRound).toEqual({
			round: 2,
			matches: [
				{
					home: "Delta",
					away: "Charlie",
					homeClubId: 1,
					awayClubId: 3,
					homePosition: posOf(1),
					awayPosition: posOf(3),
					homeGoals: 0,
					awayGoals: 1,
				},
				{
					home: "Bravo",
					away: "Alfa",
					homeClubId: 4,
					awayClubId: 2,
					homePosition: 1,
					awayPosition: posOf(2),
					homeGoals: 3,
					awayGoals: 0,
				},
			],
		});
		for (const m of s.previousRound?.matches ?? []) {
			expect(m.homePosition).not.toBeNull();
			expect(m.awayPosition).not.toBeNull();
		}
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
			result: { home: "Delta", away: "Alfa", homeGoals: 2, awayGoals: 1 },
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
			// The last league position of season 1.
			round: LAST,
			fixtureId: 5,
			changes: [{ minute: 60, by: "ai", kind: "takeover" }],
			result: { home: "Delta", away: "Bravo", homeGoals: 1, awayGoals: 3 },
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

	it("position 0 of season 2 as step 1: the end of season 1; after the Shield its own row (super-cups p1)", () => {
		const live = seasonTurn.liveMatch;
		if (!live) throw new Error("fixture");
		const start = { ...seasonTurn, currentStep: 0 };
		expect(buildRoundScreen(start).aiFinished).toMatchObject({
			home: "Delta",
			fromMinute: 60,
		});
		expect(
			buildRoundScreen({
				...seasonTurn,
				liveMatch: { ...live, seasonNo: 2, round: 0 },
			}).aiFinished,
		).toMatchObject({ home: "Delta", fromMinute: 60 });
		// Season 1 has no season before it.
		expect(
			buildRoundScreen({
				...start,
				seasonNo: 1,
				liveMatch: { ...live, seasonNo: 0 },
			}).aiFinished,
		).toBeNull();
	});

	it("step 1 after play-offs: only a row of the final (position 56) is reported", () => {
		const live = seasonTurn.liveMatch;
		if (!live) throw new Error("fixture");
		const withPlayoffs = { ...seasonTurn, previousPlayoffRound: 3 };
		// The last league step is not the end of that season any more.
		expect(buildRoundScreen(withPlayoffs).aiFinished).toBeNull();
		expect(
			buildRoundScreen({
				...withPlayoffs,
				liveMatch: { ...live, round: P.final },
			}).aiFinished,
		).toMatchObject({ home: "Delta", away: "Bravo", fromMinute: 60 });
	});

	it("play-off steps and the season end: the row of the step before, clubs from the row", () => {
		const live = afterRound1.liveMatch;
		if (!live) throw new Error("fixture");
		for (const step of [P.semi1, P.semi2, P.final, END]) {
			const s = buildRoundScreen({
				...base,
				currentStep: step,
				currentRound: 4,
				liveMatch: {
					...live,
					round: step - 1,
					// A play-off match: not among the league fixtures.
					fixtureId: 900,
					result: { home: "Echo", away: "Delta", homeGoals: 0, awayGoals: 2 },
				},
			});
			expect(s.aiFinished).toMatchObject({ home: "Echo", away: "Delta" });
		}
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
		currentStep: CALENDAR.positionOfLeagueStep(17),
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
			{ ...competitions[0], country: "England", own: true },
			{ ...competitions[1], country: "England", own: false },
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
		expect(s.previousRound).toMatchObject({
			round: 2,
			matches: [
				{ home: "Kilo", away: "Mike", homeGoals: 2, awayGoals: 2 },
				{ home: "November", away: "Lima", homeGoals: 1, awayGoals: 0 },
			],
		});
		for (const m of s.previousRound?.matches ?? []) {
			const pos = (id: number) =>
				s.standings.table.all.find((r) => r.clubId === id)?.position ?? null;
			expect(m.homePosition).toBe(pos(m.homeClubId));
			expect(m.awayPosition).toBe(pos(m.awayClubId));
		}
		// The user's own tile stays: his club, his round and his next match.
		expect(s.clubName).toBe("Delta");
		expect(s.round).toBe(2);
		expect(s.nextMatch).toMatchObject({ fixtureId: 3, opponent: "Charlie" });
		expect(s.tabs.find((x) => x.own)?.competitionSeasonId).toBe(10);
	});

	it("hiszpanska zakladka po kroku 45: ostatnia kolejka zagrana, gracz nadal w lidze", () => {
		const s = buildRoundScreen({
			...world,
			currentStep: CALENDAR.positionOfLeagueStep(46),
			view: { ...view, leagueApiId: 140, totalRounds: 3 },
		});
		expect(s.country).toBe("England");
		expect(s.playoffs).toBeNull();
		expect(s.previousRound?.round).toBe(3);
	});

	it("zakladka niesie kraj swojej ligi", () => {
		const s = buildRoundScreen({
			...world,
			competitions: [
				...competitions,
				{ competitionSeasonId: 50, leagueApiId: 140, tier: 1 },
			],
		});
		expect(s.tabs.map((x) => [x.leagueApiId, x.country, x.own])).toEqual([
			[39, "England", true],
			[42, "England", false],
			[140, "Spain", false],
		]);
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

describe("buildRoundScreen: play-off steps (season-transition p6)", () => {
	const playoffClubs = [1, 2, 3, 4, 21, 22, 23, 24].map((clubId) => ({
		clubId,
		name: `Club ${clubId}`,
	}));
	const match = (
		fixtureId: number,
		leagueApiId: number,
		round: number,
		homeClubId: number,
		awayClubId: number,
		score?: [number, number],
		penalties?: { home: number; away: number },
	): RoundScreenInput["playoffs"][number] => ({
		fixtureId,
		leagueApiId,
		squadSource: "game_playoff",
		round,
		homeClubId,
		awayClubId,
		kickoffAt: new Date(Date.UTC(2025, 4, round)),
		result: score
			? {
					homeGoals: score[0],
					awayGoals: score[1],
					extraTime: penalties !== undefined,
					...(penalties ? { penalties } : {}),
				}
			: null,
	});
	// The user's club 1 (Championship) won its tie on penalties, club 3 the other one on goals.
	const semis = [
		match(1000, 40, 1, 2, 1, [1, 0]),
		match(1001, 40, 1, 4, 3, [0, 2]),
		match(1002, 40, 2, 1, 2, [2, 1], { home: 5, away: 4 }),
		match(1003, 40, 2, 3, 4, [1, 1]),
		match(1100, 41, 1, 22, 21, [0, 0]),
		match(1101, 41, 1, 24, 23, [0, 0]),
	];
	const at = (
		step: number,
		playoffs: RoundScreenInput["playoffs"],
		clubId = 1,
	) =>
		buildRoundScreen({
			...base,
			clubId,
			currentStep: step,
			currentRound: 4,
			playoffs,
			playoffClubs,
		});
	const unplayed = (m: RoundScreenInput["playoffs"][number]) => ({
		...m,
		result: null,
	});

	it("semi1 (54): the user's first leg is the next match", () => {
		const s = at(P.semi1, semis.filter((m) => m.round === 1).map(unplayed));
		expect(s.step).toBe(P.semi1);
		expect(s.playoffs?.stage).toBe("semi1");
		expect(s.nextMatch).toEqual({
			fixtureId: 1000,
			opponent: "Club 2",
			home: false,
			neutral: false,
			kickoffAt: new Date(Date.UTC(2025, 4, 1)),
			round: 1,
		});
	});

	it("semi2 (55): the second leg, not the played first one", () => {
		const s = at(
			P.semi2,
			semis.map((m) => (m.round === 2 ? unplayed(m) : m)),
		);
		expect(s.playoffs?.stage).toBe("semi2");
		expect(s.nextMatch).toMatchObject({
			fixtureId: 1002,
			home: true,
			round: 2,
		});
	});

	it("a match of the current stage that has a result is not the next one", () => {
		expect(at(P.semi1, semis).nextMatch).toBeNull();
	});

	it("final (56): the final on a neutral pitch; a knocked-out club has no match", () => {
		const matches = [...semis, match(1200, 40, 3, 1, 3)];
		const s = at(P.final, matches);
		expect(s.playoffs?.stage).toBe("final");
		expect(s.nextMatch).toMatchObject({
			fixtureId: 1200,
			opponent: "Club 3",
			neutral: true,
		});
		expect(at(P.final, matches, 2).nextMatch).toBeNull();
		expect(at(P.final, matches, 9).nextMatch).toBeNull();
	});

	it("ladders per league: legs, aggregate, winners and the pending final", () => {
		const [championship, leagueOne] =
			at(P.semi2, semis).playoffs?.ladders ?? [];
		expect(championship?.leagueApiId).toBe(40);
		expect(leagueOne?.leagueApiId).toBe(41);
		const [own, other] = championship?.semis ?? [];
		expect(own?.legs.map((m) => m.fixtureId)).toEqual([1000, 1002]);
		// From the first leg's home (club 2) and away (club 1): 1+1 and 0+2.
		expect(own?.aggregate).toEqual({ home: 2, away: 2 });
		expect(own?.winnerClubId).toBe(1);
		expect(own?.legs[1]?.result?.penalties).toEqual({ home: 5, away: 4 });
		expect(other?.aggregate).toEqual({ home: 1, away: 3 });
		expect(other?.winnerClubId).toBe(3);
		expect(championship?.final).toBeNull();
		// Only first legs: the aggregate of one match, no winner yet.
		expect(leagueOne?.semis[0]?.aggregate).toEqual({ home: 0, away: 0 });
		expect(leagueOne?.semis[0]?.winnerClubId).toBeNull();
		expect(
			at(P.semi1, semis.map(unplayed)).playoffs?.ladders[0]?.semis[0]
				?.aggregate,
		).toBeNull();
	});

	it("league steps and the season end: no play-off stage; at the season end (57) no next match", () => {
		expect(buildRoundScreen(base).playoffs).toBeNull();
		const s = at(END, semis);
		expect(s.step).toBe(END);
		expect(s.playoffs).toBeNull();
		expect(s.nextMatch).toBeNull();
	});

	// Spain's rounds 1-4 are played at positions 62-65, England's 1-3 at 63-65.
	const spain = [
		match(2000, 141, 1, 21, 22, [1, 0]),
		match(2001, 141, 2, 22, 21, [2, 0]),
		match(2002, 141, 3, 21, 23, [3, 0]),
	];

	it("a user in England sees Spain's play-offs beside his own", () => {
		const shown = at(P.semi2, [...semis, ...spain]);
		const alone = at(P.semi2, semis);
		expect(shown.playoffs?.stage).toBe("semi2");
		expect(shown.playoffs?.ladders.slice(0, 2)).toEqual(
			alone.playoffs?.ladders,
		);
		expect(shown.playoffs?.ladders.map((l) => l.leagueApiId)).toEqual([
			40, 41, 141,
		]);
		// The last results stay those of the league shown: England's here.
		expect(shown.previousPlayoff).toEqual(alone.previousPlayoff);
	});

	it("Spain's results show only once the user has played that position", () => {
		const legs = (step: number) =>
			at(step, spain)
				.playoffs?.ladders.flatMap((l) => [
					...l.semis.flatMap((s) => s.legs),
					...(l.finalTie?.legs ?? []),
				])
				.map((m) => m.result !== null);
		expect(legs(LAST)).toEqual([false, false, false]);
		expect(legs(P.semi1)).toEqual([true, false, false]);
		expect(legs(P.semi2)).toEqual([true, true, false]);
		expect(legs(P.final)).toEqual([true, true, true]);
		// Nothing derived from a hidden leg either.
		const [ladder] = at(P.semi1, spain).playoffs?.ladders ?? [];
		expect(ladder?.semis[0]).toMatchObject({
			aggregate: { home: 1, away: 0 },
			winnerClubId: null,
			byPosition: false,
		});
	});

	it("the last league position in England: Spain's ladders without a stage of the user", () => {
		const s = at(LAST, spain.map(unplayed));
		expect(s.playoffs?.stage).toBeNull();
		expect(s.playoffs?.ladders).toHaveLength(1);
	});

	it("previousPlayoff follows the country of the league shown", () => {
		const screen = buildRoundScreen({
			...base,
			currentStep: P.semi1,
			currentRound: 4,
			playoffs: [
				...semis.map(unplayed),
				...spain,
				{ ...match(2003, 875, 1, 2, 3, [0, 0]), squadSource: "game_playout" },
				match(2004, 875, 1, 1, 4, [0, 0]),
			],
			playoffClubs,
			view: {
				competitionSeasonId: 60,
				leagueApiId: 141,
				totalRounds: 3,
				clubs,
				fixtures,
				results: [],
				goals: [],
			},
		});
		expect(screen.previousPlayoff?.stage).toBe("semi1");
		expect(
			screen.previousPlayoff?.leagues.map((l) => [
				l.leagueApiId,
				l.squadSource,
				l.matches.length,
			]),
		).toEqual([
			[141, "game_playoff", 1],
			[875, "game_playoff", 1],
			[875, "game_playout", 1],
		]);
	});

	it("a user in Spain: the stage names of his country, the play-out as such", () => {
		const stage = (step: number, clubId: number | null) =>
			buildRoundScreen({
				...base,
				leagueApiId: 875,
				clubId,
				currentStep: step,
				currentRound: 4,
				playoffs: [
					match(2100, 875, 1, 3, 4),
					{ ...match(2101, 875, 1, 1, 2), squadSource: "game_playout" },
					{ ...match(2102, 875, 2, 2, 1), squadSource: "game_playout" },
				],
				playoffClubs,
			}).playoffs?.stage;
		expect([62, 63, 64, 65].map((step) => stage(step, 3))).toEqual([
			"semi1",
			"semi2",
			"final1",
			"final2",
		]);
		expect([62, 63, 64].map((step) => stage(step, 1))).toEqual([
			"playout1",
			"playout2",
			"final1",
		]);
		expect(stage(62, null)).toBe("semi1");
	});

	it("a user in Spain: his own round, the final is played home and away", () => {
		const clubId = 1;
		const leg3 = match(2100, 436, 3, 1, 3);
		const screen = (step: number) =>
			buildRoundScreen({
				...base,
				leagueApiId: 435,
				clubId,
				currentStep: step,
				currentRound: 4,
				playoffs: [leg3, match(2101, 436, 4, 3, 1)],
				playoffClubs,
			});
		expect(screen(64).nextMatch).toMatchObject({
			fixtureId: 2100,
			round: 3,
			home: true,
			neutral: false,
		});
		expect(screen(65).nextMatch).toMatchObject({
			fixtureId: 2101,
			round: 4,
			home: false,
			neutral: false,
		});
	});

	it("previousPlayoff: positions 55-57 show the stage before, per league, with marks", () => {
		const finals = [
			match(1200, 40, 3, 1, 3, [1, 1], { home: 4, away: 3 }),
			match(1300, 41, 3, 22, 24, [2, 0]),
		];
		const all = [...semis, ...finals];
		expect(at(P.semi1, all).previousPlayoff).toBeNull();
		const s48 = at(P.semi2, all).previousPlayoff;
		expect(s48?.stage).toBe("semi1");
		expect(s48?.leagues.map((l) => l.leagueApiId)).toEqual([40, 41]);
		expect(s48?.leagues[0]?.matches).toEqual([
			{
				home: "Club 2",
				away: "Club 1",
				homeClubId: 2,
				awayClubId: 1,
				homeGoals: 1,
				awayGoals: 0,
				extraTime: false,
			},
			{
				home: "Club 4",
				away: "Club 3",
				homeClubId: 4,
				awayClubId: 3,
				homeGoals: 0,
				awayGoals: 2,
				extraTime: false,
			},
		]);
		const s49 = at(P.final, all).previousPlayoff;
		expect(s49?.stage).toBe("semi2");
		expect(s49?.leagues[0]?.matches[0]).toEqual({
			home: "Club 1",
			away: "Club 2",
			homeClubId: 1,
			awayClubId: 2,
			homeGoals: 2,
			awayGoals: 1,
			extraTime: true,
			penalties: { home: 5, away: 4 },
		});
		const s50 = at(END, all).previousPlayoff;
		expect(s50?.stage).toBe("final");
		expect(s50?.leagues[0]?.matches[0]).toMatchObject({
			extraTime: true,
			penalties: { home: 4, away: 3 },
		});
		expect(s50?.leagues[1]?.matches).toHaveLength(1);
	});

	it("previousPlayoff: null without play-offs (old season at the season end) and in league steps", () => {
		expect(at(END, []).previousPlayoff).toBeNull();
		expect(at(P.semi2, []).previousPlayoff).toBeNull();
		expect(buildRoundScreen(base).previousPlayoff).toBeNull();
		// An unplayed stage is not shown.
		expect(at(END, semis.map(unplayed)).previousPlayoff).toBeNull();
	});
});

describe("buildRoundScreen: League Cup", () => {
	const row = (
		fixtureId: number,
		round: number,
		homeClubId: number,
		awayClubId: number,
		result: RoundScreenInput["cupMatches"][number]["result"] = null,
	): RoundScreenInput["cupMatches"][number] => ({
		cup: LEAGUE_CUP_ID,
		fixtureId,
		round,
		kickoffAt: new Date(Date.UTC(2024, 8, round)),
		homeClubId,
		awayClubId,
		homeName: `Club ${homeClubId}`,
		awayName: `Club ${awayClubId}`,
		homeLeagueApiId: 39,
		awayLeagueApiId: 40,
		result,
	});
	const at = (
		position: number,
		cupMatches: RoundScreenInput["cupMatches"],
		clubId = 1,
	) =>
		buildRoundScreen({
			...base,
			clubId,
			currentStep: position,
			currentRound: 3,
			cupMatches,
		});
	const cup1 = CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 1);
	const cup2 = CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 2);
	const cupFinal = CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 7);

	it("no cup before round 1 is drawn", () => {
		expect(buildRoundScreen(base).cup).toBeNull();
	});

	it("cup position: the user's fixture is the next match, the round's matches are listed", () => {
		const s = at(cup1, [row(1, 1, 1, 2), row(2, 1, 3, 4)]);
		expect(s.cup?.round).toBe(1);
		expect(s.cup?.fixtures.map((f) => f.fixtureId)).toEqual([1, 2]);
		expect(s.cup?.previous).toBeNull();
		expect(s.cup?.ownFixture).toMatchObject({
			fixtureId: 1,
			opponent: "Club 2",
			home: true,
			neutral: false,
		});
		expect(s.nextMatch).toMatchObject({
			fixtureId: 1,
			round: 1,
			opponent: "Club 2",
		});
	});

	it("a club out of the cup has no own fixture and no next match at a cup position", () => {
		const s = at(cup1, [row(1, 1, 5, 6), row(2, 1, 3, 4)]);
		expect(s.cup?.ownFixture).toBeNull();
		// Not in round 1 and no earlier round: he enters later, he is not out.
		expect(s.cup?.out).toBe(false);
		expect(s.nextMatch).toBeNull();
		// Lost round 1, absent from round 2: out.
		const lost = at(cup2, [
			row(1, 1, 1, 2, { homeGoals: 0, awayGoals: 1, extraTime: false }),
			row(3, 2, 2, 3),
		]);
		expect(lost.cup?.out).toBe(true);
		expect(lost.cup?.ownFixture).toBeNull();
	});

	it("later position: previous round with aet and penalties, 90' + penalties without extra time", () => {
		const matches = [
			row(1, 1, 1, 2, {
				homeGoals: 1,
				awayGoals: 1,
				extraTime: false,
				penalties: { home: 4, away: 3 },
			}),
			row(2, 1, 3, 4, { homeGoals: 2, awayGoals: 0, extraTime: false }),
			row(3, 2, 1, 3),
		];
		const s = at(cup2, matches);
		expect(s.cup?.round).toBe(2);
		expect(s.cup?.ownFixture?.fixtureId).toBe(3);
		expect(s.cup?.previous?.round).toBe(1);
		expect(s.cup?.previous?.matches[0]?.result).toEqual({
			homeGoals: 1,
			awayGoals: 1,
			extraTime: false,
			penalties: { home: 4, away: 3 },
		});
		// A league position after the round: no current round, the same previous results.
		const league = at(CALENDAR.positionOfLeagueStep(3), matches);
		expect(league.cup?.round).toBeNull();
		expect(league.cup?.fixtures).toEqual([]);
		expect(league.cup?.previous?.round).toBe(1);
		expect(league.nextMatch?.round).not.toBeNull();
	});

	it("upcomingCup: the round of the next position, from a league position only, also before the cup exists", () => {
		const league = (step: number) =>
			buildRoundScreen({ ...base, currentStep: step });
		expect(
			league(CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 1) - 1).upcomingCup,
		).toEqual({
			cup: LEAGUE_CUP_ID,
			round: 1,
			drawPending: false,
			matches: [],
			ownFixture: null,
		});
		const later = CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 2) - 1;
		const first = row(1, 1, 1, 2, {
			homeGoals: 1,
			awayGoals: 0,
			extraTime: false,
		});
		// A later round of a cup the season does not have is not announced.
		expect(league(later).upcomingCup).toBeNull();
		expect(at(later, [first]).upcomingCup).toEqual({
			cup: LEAGUE_CUP_ID,
			round: 2,
			drawPending: false,
			matches: [],
			ownFixture: null,
		});
		expect(
			league(CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 1) + 1).upcomingCup,
		).toBeNull();
		expect(
			league(CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 1) + 2).upcomingCup,
		).toBeNull();
		expect(at(cup1, [row(1, 1, 1, 2)]).upcomingCup).toBeNull();
	});

	it("rounds: a round stored after the round before stays hidden until its draw position", () => {
		const matches = [
			row(1, 1, 1, 2, { homeGoals: 1, awayGoals: 0, extraTime: false }),
			row(2, 1, 3, 4, { homeGoals: 2, awayGoals: 0, extraTime: false }),
			row(3, 2, 1, 3),
		];
		const stored = CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 2) - 3;
		const hidden = at(stored, matches);
		expect(hidden.cup?.rounds.map((r) => r.round)).toEqual([1]);
		expect(hidden.cup?.rounds[0]?.matches.map((m) => m.fixtureId)).toEqual([
			1, 2,
		]);
		expect(hidden.cup?.rounds[0]?.matches[0]).toMatchObject({
			homeLeagueApiId: 39,
			awayLeagueApiId: 40,
		});
		expect(
			at(
				CALENDAR.cupDrawPosition(LEAGUE_CUP_ID, 2) - 1,
				matches,
			).cup?.rounds.map((r) => r.round),
		).toEqual([1]);
		expect(
			at(CALENDAR.cupDrawPosition(LEAGUE_CUP_ID, 2), matches).cup?.rounds.map(
				(r) => r.round,
			),
		).toEqual([1, 2]);
		expect(
			at(
				CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 2),
				matches,
			).cup?.rounds.map((r) => r.round),
		).toEqual([1, 2]);
	});

	describe("upcomingCup drawn one league step earlier (cup-draw-earlier)", () => {
		const d1 = CALENDAR.cupDrawPosition(LEAGUE_CUP_ID, 1);
		const screen = (
			position: number,
			cupMatches: RoundScreenInput["cupMatches"],
			totalRounds = 46,
			clubId: number | null = 1,
		) =>
			buildRoundScreen({
				...base,
				clubId,
				currentStep: position,
				totalRounds,
				cupMatches,
			});

		it("46 rounds at the draw position: the drawn round in draw order with the user's pair", () => {
			const s = screen(d1, [row(5, 1, 3, 4), row(4, 1, 6, 1)]);
			expect(s.upcomingCup?.cup).toBe(LEAGUE_CUP_ID);
			expect(s.upcomingCup?.round).toBe(1);
			expect(s.upcomingCup?.matches.map((m) => m.fixtureId)).toEqual([4, 5]);
			expect(s.upcomingCup?.ownFixture).toMatchObject({
				opponent: "Club 6",
				opponentLeagueApiId: 39,
				home: false,
				neutral: false,
			});
			expect(s.cup?.rounds.map((r) => r.round)).toEqual([1]);
		});

		it("not drawn yet: no matches; club not in the round: no own fixture", () => {
			expect(screen(d1, []).upcomingCup).toMatchObject({
				round: 1,
				matches: [],
				ownFixture: null,
			});
			const out = screen(d1, [row(4, 1, 5, 6)]);
			expect(out.upcomingCup?.matches).toHaveLength(1);
			expect(out.upcomingCup?.ownFixture).toBeNull();
		});

		it("38 rounds: the round after the user's next own match", () => {
			// Position 38: his next match is at 39, the draw position of League Cup round 6 (40).
			const r6 = [row(20, 6, 1, 2), row(21, 6, 3, 4)];
			const s = screen(38, r6, 38);
			expect(s.upcomingCup).toMatchObject({ cup: LEAGUE_CUP_ID, round: 6 });
			expect(s.upcomingCup?.matches.map((m) => m.fixtureId)).toEqual([20, 21]);
			expect(s.upcomingCup?.ownFixture?.opponent).toBe("Club 2");
			// The same position with 46 rounds: nothing announced yet.
			expect(screen(38, r6, 46).upcomingCup).toBeNull();
			// Position 1: League Cup round 1 (3) not drawn yet.
			expect(screen(1, [], 38).upcomingCup).toMatchObject({
				round: 1,
				matches: [],
			});
			// Unemployed: the game's own position.
			expect(screen(1, [], 38, null).upcomingCup).toBeNull();
		});

		it("null for a cup of another country than the user's league", () => {
			const drawn = [row(5, 1, 3, 4), row(4, 1, 6, 1)];
			const at = {
				...base,
				currentStep: d1,
				totalRounds: 38,
				cupMatches: drawn,
			};
			expect(buildRoundScreen(at).upcomingCup?.round).toBe(1);
			// La Liga; also for an unemployed user whose last club is there.
			for (const clubId of [1, null]) {
				const s = buildRoundScreen({ ...at, clubId, leagueApiId: 140 });
				expect(s.country).toBe("Spain");
				expect(s.upcomingCup).toBeNull();
				// The cup itself stays on the screen.
				expect(s.cup?.cup).toBe(LEAGUE_CUP_ID);
			}
		});

		it("null after the cup position", () => {
			expect(screen(cup1 + 1, [row(4, 1, 5, 6)]).upcomingCup).toBeNull();
		});
	});

	describe("a draw not seen yet (screen-pack-3 p3)", () => {
		const pendingDraws = new Set([drawKey(LEAGUE_CUP_ID, 2)]);
		const lost = { homeGoals: 0, awayGoals: 1, extraTime: false };
		const matches = [
			row(1, 1, 1, 2, lost),
			row(2, 1, 3, 4, lost),
			row(3, 2, 2, 4),
		];
		const screen = (
			currentStep: number,
			clubId: number | null,
			pending: ReadonlySet<string> | undefined,
			cupMatches = matches,
		) =>
			buildRoundScreen({
				...base,
				clubId,
				currentStep,
				currentRound: 3,
				totalRounds: 46,
				cupMatches,
				pendingDraws: pending,
			});

		it("before the cup position: no opponent, the pairs only for the draw window", () => {
			const hidden = screen(cup2 - 1, 2, pendingDraws).upcomingCup;
			expect(hidden).toMatchObject({
				round: 2,
				drawPending: true,
				ownFixture: null,
			});
			expect(hidden?.matches.map((m) => m.fixtureId)).toEqual([3]);
			const seen = screen(cup2 - 1, 2, new Set()).upcomingCup;
			expect(seen?.drawPending).toBe(false);
			expect(seen?.ownFixture?.opponent).toBe("Club 4");
		});

		it("the reveal position comes first: a pending round is not announced before it", () => {
			const s = screen(cup2 - 2, 2, pendingDraws);
			expect(s.upcomingCup).toBeNull();
			expect(s.cup?.rounds.map((r) => r.round)).toEqual([1]);
		});

		it("a round not drawn yet has no draw to see", () => {
			const s = screen(cup2 - 1, 2, pendingDraws, matches.slice(0, 2));
			expect(s.upcomingCup).toMatchObject({ drawPending: false, matches: [] });
		});

		it("at the cup position: no own match and no pairs outside `rounds`", () => {
			const hidden = screen(cup2, 2, pendingDraws);
			expect(hidden.cup).toMatchObject({
				round: 2,
				drawPending: true,
				ownFixture: null,
				fixtures: [],
				out: false,
			});
			expect(hidden.nextMatch).toBeNull();
			expect(
				hidden.cup?.rounds.find((r) => r.round === 2)?.matches,
			).toHaveLength(1);
			// The round before stays on the screen.
			expect(hidden.cup?.previous?.round).toBe(1);
			const seen = screen(cup2, 2, undefined);
			expect(seen.cup).toMatchObject({
				drawPending: false,
				ownFixture: { opponent: "Club 4" },
			});
			expect(seen.nextMatch?.fixtureId).toBe(3);
		});

		it("a user knocked out before is out also while the draw waits; an unemployed one has it too", () => {
			expect(screen(cup2, 1, pendingDraws).cup).toMatchObject({
				out: true,
				drawPending: true,
				fixtures: [],
			});
			expect(screen(cup2, null, pendingDraws).cup).toMatchObject({
				out: false,
				drawPending: true,
				fixtures: [],
			});
		});

		it("the draw of another round or cup hides nothing", () => {
			const other = new Set([drawKey(LEAGUE_CUP_ID, 3), drawKey(FA_CUP_ID, 2)]);
			expect(screen(cup2, 2, other).cup?.drawPending).toBe(false);
			expect(screen(cup2 - 1, 2, other).upcomingCup?.drawPending).toBe(false);
		});

		it("a super cup and a second leg have no draw to wait for", () => {
			const spain = (cup: CupId, round: number) => {
				const step = CALENDAR.positionOfCupRound(cup, round);
				return buildRoundScreen({
					...base,
					leagueApiId: 140,
					clubId: 1,
					currentStep: step,
					totalRounds: 42,
					cupMatches: [{ ...row(9, round, 1, 2), cup }],
					// What loadPendingDraws gives there: other rounds only, these have no message.
					pendingDraws: new Set([drawKey(COPA_DEL_REY_ID, 7)]),
				}).cup;
			};
			for (const s of [spain(SUPERCOPA_ID, 1), spain(COPA_DEL_REY_ID, 8)]) {
				expect(s).toMatchObject({
					drawPending: false,
					ownFixture: { opponent: "Club 2" },
				});
			}
		});
	});

	describe("two countries (copa-del-rey p1)", () => {
		const copa = (
			fixtureId: number,
			round: number,
			result: RoundScreenInput["cupMatches"][number]["result"] = null,
		) => ({
			...row(fixtureId, round, 1, 2, result),
			cup: COPA_DEL_REY_ID as CupId,
		});
		const fa = (fixtureId: number, round: number) => ({
			...row(fixtureId, round, 7, 8),
			cup: FA_CUP_ID as CupId,
		});
		const won = {
			homeGoals: 1,
			awayGoals: 0,
			extraTime: false,
			homePens: null,
			awayPens: null,
		};
		const screen = (
			currentStep: number,
			cupMatches: RoundScreenInput["cupMatches"],
			leagueApiId = 140,
		) => buildRoundScreen({ ...base, currentStep, leagueApiId, cupMatches });
		// FA Cup round 1 and Copa round 2.
		const shared = CALENDAR.positionOfCupRound(FA_CUP_ID, 1);

		it("a shared position: the cup of the user's country", () => {
			const drawn = [copa(1, 2), fa(2, 1)];
			expect(screen(shared, drawn).cup).toMatchObject({
				cup: COPA_DEL_REY_ID,
				round: 2,
				ownFixture: { fixtureId: 1 },
			});
			expect(screen(shared, drawn, 39).cup).toMatchObject({
				cup: FA_CUP_ID,
				round: 1,
			});
		});

		it("a career from before the Copa: a user in Spain still has a cup round to play", () => {
			expect(screen(shared, [fa(2, 1)]).cup).toMatchObject({
				cup: FA_CUP_ID,
				round: 1,
				ownFixture: null,
			});
		});

		it("a career from before the Copa: no round of it is announced past round 1", () => {
			const long = (step: number, cupMatches: RoundScreenInput["cupMatches"]) =>
				buildRoundScreen({
					...base,
					leagueApiId: 140,
					currentStep: step,
					totalRounds: 42,
					cupMatches,
				}).upcomingCup;
			expect(long(shared - 1, [fa(2, 1)])).toBeNull();
			expect(long(shared - 1, [fa(2, 1), copa(1, 2)])).toMatchObject({
				cup: COPA_DEL_REY_ID,
				round: 2,
			});
		});

		it("the second leg carries the first one, at its position and announced before it", () => {
			const semi2 = CALENDAR.positionOfCupRound(COPA_DEL_REY_ID, 8);
			const matches = [
				copa(1, 7, won),
				{
					...copa(2, 8),
					homeClubId: 2,
					awayClubId: 1,
					firstLeg: { home: 0, away: 1 },
				},
			];
			const at2 = screen(semi2, matches).cup;
			expect(at2).toMatchObject({ round: 8, out: false });
			expect(at2?.ownFixture?.home).toBe(false);
			expect(at2?.fixtures.map((m) => m.firstLeg)).toEqual([
				{ home: 0, away: 1 },
			]);
			expect(at2?.previous?.matches[0]?.firstLeg).toBeUndefined();
			const before = buildRoundScreen({
				...base,
				leagueApiId: 140,
				currentStep: semi2 - 1,
				totalRounds: 42,
				cupMatches: matches,
			}).upcomingCup;
			expect(before).toMatchObject({ cup: COPA_DEL_REY_ID, round: 8 });
			expect(before?.matches[0]?.firstLeg).toEqual({ home: 0, away: 1 });
		});

		it("a position with an English cup only: that round; between the cups his country's", () => {
			const matches = [copa(1, 1, won), row(3, 3, 7, 8, won), fa(2, 1)];
			const lc3 = CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 3);
			expect(screen(lc3, matches).cup).toMatchObject({
				cup: LEAGUE_CUP_ID,
				round: 3,
			});
			expect(screen(lc3 + 1, matches).cup).toMatchObject({
				cup: COPA_DEL_REY_ID,
				round: null,
			});
			expect(screen(lc3 + 1, matches, 39).cup?.cup).toBe(LEAGUE_CUP_ID);
		});
	});

	describe("super cups (super-cups p1)", () => {
		const shield = {
			...row(1, 1, 1, 2),
			cup: COMMUNITY_SHIELD_ID as CupId,
		};
		const semis = [row(2, 1, 1, 2), row(3, 1, 3, 4)].map((m) => ({
			...m,
			cup: SUPERCOPA_ID as CupId,
		}));

		it("position 0: the Shield, the user's match or a stage without him", () => {
			const own = at(0, [shield]);
			expect(own.cup).toMatchObject({
				cup: COMMUNITY_SHIELD_ID,
				round: 1,
				ownFixture: { fixtureId: 1, neutral: true },
			});
			expect(own.upcomingCup).toBeNull();
			expect(at(0, [shield], 3).cup).toMatchObject({
				round: 1,
				ownFixture: null,
			});
			// A user in Spain plays the position as a stage too.
			expect(
				buildRoundScreen({
					...base,
					leagueApiId: 140,
					clubId: 3,
					currentStep: 0,
					cupMatches: [shield],
				}).cup,
			).toMatchObject({ cup: COMMUNITY_SHIELD_ID, ownFixture: null });
		});

		it("screenCupOf looks back to position 0", () => {
			expect(screenCupOf(1, "England", new Set([COMMUNITY_SHIELD_ID]))).toBe(
				COMMUNITY_SHIELD_ID,
			);
			// An older career without the Shield: the next cup, as before.
			expect(screenCupOf(1, "England", new Set([LEAGUE_CUP_ID]))).toBe(
				LEAGUE_CUP_ID,
			);
		});

		it("the semi-finals are announced at 19, the final at 26 once it is known", () => {
			const spain = (step: number, cupMatches: typeof semis) =>
				buildRoundScreen({
					...base,
					leagueApiId: 140,
					currentStep: step,
					totalRounds: 42,
					cupMatches,
				}).upcomingCup;
			expect(spain(19, semis)).toMatchObject({
				cup: SUPERCOPA_ID,
				round: 1,
				ownFixture: { neutral: true },
			});
			expect(spain(26, semis)).toMatchObject({ round: 2, ownFixture: null });
			// A career past the semi-finals before the update has no Supercopa this season.
			expect(spain(26, [])).toBeNull();
		});

		it("a career saved at 19 before the update: announced, its pairs not known yet (super-cups p2)", () => {
			const s = buildRoundScreen({
				...base,
				leagueApiId: 140,
				currentStep: 19,
				totalRounds: 42,
				cupMatches: [],
			});
			expect(s.upcomingCup).toMatchObject({
				cup: SUPERCOPA_ID,
				round: 1,
				matches: [],
			});
		});

		it("position 0 has no previous round; then the Shield is the cup's previous one (super-cups p2)", () => {
			const start = buildRoundScreen({
				...base,
				currentStep: 0,
				currentRound: 1,
				cupMatches: [shield],
			});
			expect(start.previousRound).toBeNull();
			expect(start.round).toBe(1);
			expect(start.currentRoundFixtures).toEqual([]);
			const played = {
				...shield,
				result: { homeGoals: 2, awayGoals: 1, extraTime: false },
			};
			expect(at(1, [played]).cup).toMatchObject({
				cup: COMMUNITY_SHIELD_ID,
				round: null,
				previous: { round: 1, matches: [{ fixtureId: 1 }] },
			});
		});
	});

	it("the final is on a neutral pitch with extra time shown in the previous results", () => {
		const final = row(9, 7, 1, 2);
		expect(at(cupFinal, [final]).cup?.ownFixture?.neutral).toBe(true);
		const played = row(9, 7, 1, 2, {
			homeGoals: 2,
			awayGoals: 2,
			extraTime: true,
			penalties: { home: 3, away: 5 },
		});
		// After the final the League Cup stays the screen's cup until the next FA round.
		expect(
			at(cupFinal + 1, [played]).cup?.previous?.matches[0]?.result?.extraTime,
		).toBe(true);
	});
});

describe("buildRoundScreen: currentRoundFixtures (ui-compact-pastel p4)", () => {
	it("league step lists every fixture of the round, the user's included", () => {
		const s = buildRoundScreen({ ...base, currentStep: 2, currentRound: 2 });
		const own = s.currentRoundFixtures.find((f) => f.fixtureId === 3);
		expect(s.currentRoundFixtures.map((f) => f.fixtureId)).toEqual([3, 4]);
		expect(s.currentRoundFixtures[0]).toMatchObject({
			home: { clubId: 1, name: "Delta" },
			away: { clubId: 3, name: "Charlie" },
		});
		expect(own).toBeDefined();
		expect(s.currentRoundFixtures.some((f) => f.home.clubId === 1)).toBe(true);
	});

	it("cup and play-off positions give an empty list", () => {
		const cupPos = CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 1);
		expect(
			buildRoundScreen({ ...base, currentStep: cupPos, currentRound: 2 })
				.currentRoundFixtures,
		).toEqual([]);
		expect(
			buildRoundScreen({ ...base, currentStep: P.semi1, currentRound: 2 })
				.currentRoundFixtures,
		).toEqual([]);
	});
});
