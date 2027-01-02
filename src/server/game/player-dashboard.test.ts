import { describe, expect, it } from "vitest";

import { ATTRIBUTE_IDS } from "~/engine/attributes";
import { freshState } from "~/engine/player-state";
import type { GenerationRow } from "./generation-history";
import {
	assemblePlayerDashboard,
	lastMatches,
	type PlayerDashboardRows,
	type PlayerDevelopmentRow,
	type PlayerMatchRow,
	seasonHistory,
	seasonStats,
} from "./player-dashboard";

let fx = 0;
const match = (over: Partial<PlayerMatchRow> = {}): PlayerMatchRow => ({
	seasonNo: 1,
	step: 1,
	fixtureId: ++fx,
	clubId: 10,
	clubName: "Home FC",
	stage: "league",
	cup: over.stage === "cup" ? 48 : null,
	playoffStage: null,
	round: 1,
	home: true,
	opponentClubId: 20,
	opponentName: "Away FC",
	result: {
		homeGoals: 1,
		awayGoals: 0,
		extraTime: false,
		homePens: null,
		awayPens: null,
	},
	minutes: 90,
	yellow: false,
	red: false,
	goals: 0,
	assists: 0,
	shots: 0,
	shotsOn: 0,
	keyPasses: 0,
	passes: 0,
	passesOk: 0,
	tackles: 0,
	saves: 0,
	conceded: 0,
	rating: 65,
	...over,
});

const dev = (
	seasonNo: number,
	over: Partial<PlayerDevelopmentRow> = {},
): PlayerDevelopmentRow => ({
	seasonNo,
	clubId: 10,
	clubName: "Home FC",
	age: 24,
	avgRating: 68,
	overallBefore: 60.04,
	overallAfter: 62.5,
	...over,
});

describe("seasonStats", () => {
	it("sums, skips nulls and counts cards", () => {
		const s = seasonStats(
			[
				match({
					goals: 2,
					assists: null,
					yellow: true,
					minutes: 90,
					rating: 70,
				}),
				match({
					goals: null,
					assists: 1,
					red: true,
					minutes: 30,
					rating: null,
				}),
				match({ goals: 1, assists: null, minutes: 90, rating: 80 }),
				match({ seasonNo: 2, goals: 9 }),
			],
			1,
		);
		expect(s.apps).toBe(3);
		expect(s.minutes).toBe(210);
		expect(s.goals).toBe(3);
		expect(s.assists).toBe(1);
		expect(s.yellow).toBe(1);
		expect(s.red).toBe(1);
		expect(s.avgRating).toBe(75);
	});

	it("is null when every value is null and for an empty season", () => {
		const s = seasonStats(
			[
				match({
					goals: null,
					shots: null,
					passes: null,
					passesOk: null,
					rating: null,
				}),
			],
			1,
		);
		expect(s.goals).toBeNull();
		expect(s.shots).toBeNull();
		expect(s.passAccuracy).toBeNull();
		expect(s.avgRating).toBeNull();
		expect(s.apps).toBe(1);
		const empty = seasonStats([], 1);
		expect(empty).toMatchObject({
			apps: 0,
			minutes: 0,
			goals: null,
			yellow: 0,
			red: 0,
			avgRating: null,
			passAccuracy: null,
		});
	});

	it("computes goalkeeper saves and conceded", () => {
		const s = seasonStats(
			[
				match({ saves: 4, conceded: 1 }),
				match({ saves: 2, conceded: 0 }),
				match({ saves: null, conceded: null }),
			],
			1,
		);
		expect(s.saves).toBe(6);
		expect(s.conceded).toBe(1);
	});

	it("computes pass accuracy from sums and gives null without passes", () => {
		const s = seasonStats(
			[
				match({ passes: 20, passesOk: 10 }),
				match({ passes: 30, passesOk: 30 }),
				match({ passes: null, passesOk: null }),
			],
			1,
		);
		expect(s.passAccuracy).toBeCloseTo(80);
		expect(
			seasonStats([match({ passes: 0, passesOk: 0 })], 1).passAccuracy,
		).toBeNull();
	});
});

describe("lastMatches", () => {
	it.each([
		{ stage: "cup", cup: 143, playoffStage: null, round: 8 },
		{ stage: "playoff", cup: null, playoffStage: "final2", round: 4 },
	] as const)(
		"uses the club's first leg even when the player missed it in $stage",
		(tie) => {
			const appearance = (home: boolean) =>
				match({
					...tie,
					home,
					clubId: 25,
					firstLeg: { homeGoals: 2, awayGoals: 3 },
				});
			expect(lastMatches([appearance(true)])[0]?.result?.aggregate).toEqual({
				for: 4,
				against: 2,
			});
			expect(lastMatches([appearance(false)])[0]?.result?.aggregate).toEqual({
				for: 2,
				against: 4,
			});
		},
	);

	it("leaves single matches, first legs and missing first-leg results alone", () => {
		const firstLeg = { homeGoals: 0, awayGoals: 1 };
		for (const row of [
			match({ firstLeg }),
			match({ stage: "cup", cup: 143, round: 7, firstLeg }),
			match({ stage: "playoff", playoffStage: "final", round: 3, firstLeg }),
			match({ stage: "cup", cup: 143, round: 8 }),
		]) {
			expect(lastMatches([row])[0]?.result?.aggregate).toBeUndefined();
		}
	});

	it("orders by season then step descending across seasons and keeps 10", () => {
		const rows = [
			...Array.from({ length: 8 }, (_, i) =>
				match({ seasonNo: 1, step: 40 + i }),
			),
			match({ seasonNo: 2, step: 1 }),
			match({ seasonNo: 2, step: 2 }),
			match({ seasonNo: 2, step: 3 }),
		];
		const out = lastMatches(rows);
		expect(out).toHaveLength(10);
		expect(out.slice(0, 4).map((m) => [m.seasonNo, m.step])).toEqual([
			[2, 3],
			[2, 2],
			[2, 1],
			[1, 47],
		]);
		expect(out[9]).toMatchObject({ seasonNo: 1, step: 41 });
	});

	it("names the club he played for in each match", () => {
		const out = lastMatches([
			match({ step: 30, clubId: 7, clubName: "New" }),
			match({ step: 20, clubId: 5, clubName: "Old" }),
		]);
		expect(out.map((m) => [m.clubId, m.clubName])).toEqual([
			[7, "New"],
			[5, "Old"],
		]);
	});

	it("takes the score from the away side", () => {
		const [m] = lastMatches([
			match({
				home: false,
				result: {
					homeGoals: 3,
					awayGoals: 1,
					extraTime: false,
					homePens: null,
					awayPens: null,
				},
			}),
		]);
		expect(m?.result).toMatchObject({ goalsFor: 1, goalsAgainst: 3 });
		expect(m?.result?.pens).toBeNull();
	});

	it("keeps extra time and the shootout from the club's side", () => {
		const result = {
			homeGoals: 2,
			awayGoals: 2,
			extraTime: true,
			homePens: 3,
			awayPens: 5,
		};
		const [away] = lastMatches([
			match({ stage: "playoff", round: 2, home: false, result }),
		]);
		expect(away?.stage).toBe("playoff");
		expect(away?.result).toEqual({
			goalsFor: 2,
			goalsAgainst: 2,
			extraTime: true,
			pens: { for: 5, against: 3 },
		});
		const [home] = lastMatches([match({ result })]);
		expect(home?.result?.pens).toEqual({ for: 3, against: 5 });
	});

	it("keeps the stage and round of a cup match for its label (league-cup p4)", () => {
		const [m] = lastMatches([
			match({ seasonNo: 1, step: 3, stage: "cup", round: 1 }),
			match({
				seasonNo: 1,
				step: 2,
				result: {
					homeGoals: 1,
					awayGoals: 1,
					extraTime: false,
					homePens: 4,
					awayPens: 5,
				},
			}),
		]);
		expect(m).toMatchObject({ stage: "cup", round: 1, step: 3 });
	});

	it("handles a missing result and empty input", () => {
		expect(lastMatches([match({ result: null })])[0]?.result).toBeNull();
		expect(lastMatches([])).toEqual([]);
	});
});

describe("seasonHistory", () => {
	const leagues = [
		{
			seasonNo: 1,
			clubId: 10,
			leagueApiId: 41,
			tier: 3,
			competitionName: "League One",
		},
		{
			seasonNo: 2,
			clubId: 10,
			leagueApiId: 40,
			tier: 2,
			competitionName: "Championship",
		},
	];

	it("lists seasons with appearances or development, a season without development has no overall", () => {
		const out = seasonHistory(
			[
				match({ seasonNo: 1, goals: 2, rating: 60 }),
				match({ seasonNo: 1, goals: 1, rating: 70 }),
				match({ seasonNo: 2, goals: null, rating: null }),
			],
			[dev(1)],
			leagues,
			"2000-01-01",
		);
		expect(out.map((r) => r.seasonNo)).toEqual([1, 2]);
		expect(out[0]).toMatchObject({
			clubName: "Home FC",
			league: { leagueApiId: 41, tier: 3, name: "League One" },
			age: 24,
			apps: 2,
			goals: 3,
			avgRating: 65,
			overallBefore: 60,
			overallAfter: 62.5,
		});
		expect(out[1]).toMatchObject({
			league: { tier: 2 },
			age: 25,
			apps: 1,
			goals: null,
			avgRating: null,
			overallBefore: null,
			overallAfter: null,
		});
	});

	it("shows a player with two clubs under the club of his last match, in one total", () => {
		const two = [
			...leagues,
			{
				seasonNo: 1,
				clubId: 30,
				leagueApiId: 39,
				tier: 1,
				competitionName: "Premier League",
			},
		];
		const rows = [
			match({ step: 40, clubId: 30, clubName: "New FC", goals: 1 }),
			match({ step: 3, goals: 2 }),
		];
		expect(seasonHistory(rows, [], two, null)[0]).toMatchObject({
			clubId: 30,
			clubName: "New FC",
			league: { tier: 1 },
			apps: 2,
			goals: 3,
		});
		// The club of the development row wins, with its league.
		expect(seasonHistory(rows, [dev(1)], two, null)[0]).toMatchObject({
			clubId: 10,
			league: { tier: 3 },
		});
	});

	it("includes a development-only season and is empty without data", () => {
		const out = seasonHistory([], [dev(3, { avgRating: 71 })], [], null);
		expect(out).toHaveLength(1);
		expect(out[0]).toMatchObject({
			seasonNo: 3,
			apps: 0,
			minutes: 0,
			league: null,
			avgRating: 71,
		});
		expect(seasonHistory([], [], [], null)).toEqual([]);
	});
});

describe("assemblePlayerDashboard", () => {
	const values = Object.fromEntries(ATTRIBUTE_IDS.map((id, i) => [id, 50 + i]));
	const base = (
		over: Partial<PlayerDashboardRows> = {},
	): PlayerDashboardRows => ({
		player: {
			playerId: 7,
			name: "J. Smith",
			firstName: "John",
			lastName: "Smith",
			birthDate: "2000-08-15",
			nationality: "England",
		},
		attributes: {
			playerId: 7,
			name: "J. Smith",
			clubId: 10,
			position: "Midfielder",
			minutes: 1000,
			heightCm: null,
			...(values as Record<(typeof ATTRIBUTE_IDS)[number], number>),
			class: 77,
		},
		club: { clubId: 10, name: "Home FC" },
		crest: null,
		seasonNo: 2,
		league: null,
		state: undefined,
		matches: [],
		development: [],
		leagues: [],
		...over,
	});

	it("builds header, visible attributes without class and fresh state", () => {
		const d = assemblePlayerDashboard(base());
		expect(d.header).toMatchObject({
			playerId: 7,
			fullName: "John Smith",
			age: 24,
			position: "Midfielder",
			nationality: "England",
			nationalityCode: "GB-ENG",
			seasonNo: 2,
			club: { clubId: 10, crest: null, league: null },
		});
		expect(Object.keys(d.attributes.values).sort()).toEqual(
			[...ATTRIBUTE_IDS].sort(),
		);
		expect(d.attributes.values).not.toHaveProperty("class");
		expect(d.header.overall).toBe(d.attributes.aggregates.overall);
		expect(d.status?.unavailable).toBeNull();
		expect(d.status?.fitness).toBe(100);
		expect(d.status?.form).toBe(freshState().form);
	});

	it("reports injury before suspension and applies recovery to fitness", () => {
		const d = assemblePlayerDashboard(
			base({
				state: {
					fitness: 60,
					form: 0.256,
					yellowCount: 0,
					suspendedFor: 2,
					injuredFor: 3,
				},
			}),
		);
		expect(d.status?.unavailable).toEqual({ kind: "injury", matches: 3 });
		expect(d.status?.fitness).toBeGreaterThan(60);
		expect(d.status?.form).toBe(0.26);
		const s = assemblePlayerDashboard(
			base({
				state: {
					fitness: 100,
					form: 0,
					yellowCount: 0,
					suspendedFor: 2,
					injuredFor: 0,
				},
			}),
		);
		expect(s.status?.unavailable).toEqual({ kind: "suspension", matches: 2 });
	});

	it("handles empty data and unknown nationality / birth date", () => {
		const d = assemblePlayerDashboard(
			base({
				player: {
					playerId: 7,
					name: "X",
					firstName: null,
					lastName: null,
					birthDate: null,
					nationality: "Atlantis",
				},
			}),
		);
		expect(d.header).toMatchObject({
			fullName: null,
			// Assumed birth date: 27 in season 1 (birthDateOrAssumed).
			age: 28,
			nationality: "Atlantis",
			nationalityCode: null,
		});
		expect(d.season.apps).toBe(0);
		expect(d.lastMatches).toEqual([]);
		expect(d.seasons).toEqual([]);
	});

	const ledger = (over: Partial<GenerationRow> = {}): GenerationRow => ({
		seasonNo: 2,
		kind: "joined",
		playerId: 7,
		playerName: "J. Smith",
		position: "Midfielder",
		clubId: 20,
		clubName: "Academy FC",
		age: 17,
		overall: 40,
		potentialStars: 4,
		...over,
	});
	const withPotential = (potential: number) => ({
		...base().attributes,
		potential,
	});
	const born = (birthDate: string | null) => ({ ...base().player, birthDate });

	it("shows the academy and the stars of a home-grown player, not the raw potential", () => {
		const d = assemblePlayerDashboard(
			base({
				player: born("2008-01-10"),
				attributes: withPotential(80),
				generations: [ledger()],
			}),
		);
		expect(d.header).toMatchObject({
			age: 17,
			potentialStars: 5,
			club: { clubId: 10 },
			academy: { seasonNo: 2, clubId: 20, clubName: "Academy FC", age: 17 },
			retired: null,
		});
		expect(d.status).not.toBeNull();
		expect(JSON.stringify(d)).not.toMatch(/"(potential|class)"/);
	});

	it("shows no stars above the prospect age or without a potential", () => {
		const stars = (over: Partial<PlayerDashboardRows>) =>
			assemblePlayerDashboard(base(over)).header;
		expect(stars({ attributes: withPotential(80) })).toMatchObject({
			age: 24,
			potentialStars: null,
			academy: null,
		});
		expect(stars({ player: born("2008-01-10") }).potentialStars).toBeNull();
	});

	it("ends the career of a retired player and keeps his history", () => {
		const rows = base({
			player: born("1988-01-10"),
			attributes: withPotential(80),
			seasonNo: 5,
			retiredSeason: 3,
			state: { ...freshState(), injuredFor: 4 },
			matches: [match({ seasonNo: 2 })],
			development: [dev(2, { age: 37 })],
			generations: [
				ledger({ kind: "retired", seasonNo: 3, clubId: 10, age: 38 }),
			],
		});
		const d = assemblePlayerDashboard(rows);
		expect(d.header).toMatchObject({
			// 38 in season 3 for good, not 40 in season 5.
			age: 38,
			club: null,
			potentialStars: null,
			retired: { seasonNo: 3, clubId: 10, clubName: "Home FC" },
		});
		expect(d.status).toBeNull();
		expect(d.lastMatches).toHaveLength(1);
		expect(d.seasons.map((s) => s.seasonNo)).toEqual([2]);
		// Without a ledger row the age is still that of the retirement season.
		expect(
			assemblePlayerDashboard({ ...rows, generations: [] }).header.age,
		).toBe(38);
	});
});
