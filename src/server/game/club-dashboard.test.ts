import { describe, expect, it } from "vitest";

import { ATTRIBUTE_IDS, type PlayerAttributes } from "~/engine/attributes";
import { freshState } from "~/engine/player-state";
import { CALENDAR, LEAGUE_CUP_ID, stepOfRound } from "~/engine/world-calendar";
import {
	assembleClubDashboard,
	type ClubRow,
	clubFixtures,
	clubLeaders,
	type FixtureRow,
	type SquadPlayerRow,
	seasonHistory,
	squadPlayer,
	squadRows,
	strengthRank,
} from "./club-dashboard";
import {
	type ClubMatchRow,
	type SeasonRow,
	tableStandingOf,
} from "./dashboard-data";
import type { GenerationRow } from "./generation-history";
import { drawKey } from "./inbox-model";
import { buildStandings } from "./standings";

let id = 0;
const player = (
	name: string,
	over: Partial<SquadPlayerRow> = {},
): SquadPlayerRow => ({
	playerId: ++id,
	name,
	position: "Midfielder",
	apps: 0,
	minutes: 0,
	goals: 0,
	assists: 0,
	ratedApps: 0,
	avgTenths: null,
	age: 25,
	nationality: "England",
	nationalityCode: "GB-ENG",
	overall: 60,
	potentialStars: null,
	attack: 60,
	creativity: 60,
	defense: 60,
	goalkeeping: 60,
	discipline: 60,
	values: Object.fromEntries(ATTRIBUTE_IDS.map((a) => [a, 60])) as Record<
		(typeof ATTRIBUTE_IDS)[number],
		number
	>,
	fitness: 100,
	unavailable: null,
	...over,
});

describe("squadRows", () => {
	it("keeps a player with 0 appearances and sorts by position, appearances, name", () => {
		const rows = squadRows([
			player("Zed", { position: "Attacker", apps: 30 }),
			player("Bob", { position: "Midfielder", apps: 5 }),
			player("Ann", { position: "Midfielder", apps: 5 }),
			player("Cid", { position: "Midfielder", apps: 9 }),
			player("Gus", { position: "Goalkeeper", apps: 0 }),
			player("Def", { position: "Defender", apps: 2 }),
		]);
		expect(rows.map((r) => r.name)).toEqual([
			"Gus",
			"Def",
			"Cid",
			"Ann",
			"Bob",
			"Zed",
		]);
		expect(rows[0]?.apps).toBe(0);
	});

	it("does not mutate the input and handles an empty squad", () => {
		const input = [player("B", { position: "Attacker" }), player("A")];
		squadRows(input);
		expect(input[0]?.name).toBe("B");
		expect(squadRows([])).toEqual([]);
	});
});

describe("clubLeaders", () => {
	it("needs goals > 0, assists > 0 and at least 5 rated appearances", () => {
		const l = clubLeaders([
			player("None", { apps: 20, ratedApps: 20, avgTenths: 70 }),
			player("Few", { apps: 4, ratedApps: 4, avgTenths: 90, goals: 1 }),
		]);
		expect(l.scorers.map((p) => p.name)).toEqual(["Few"]);
		expect(l.assisters).toEqual([]);
		expect(l.ratings.map((p) => p.name)).toEqual(["None"]);
		expect(clubLeaders([]).ratings).toEqual([]);
	});

	it("takes the top 3 and breaks goal ties by fewer appearances, then name", () => {
		const l = clubLeaders([
			player("D", { goals: 5, apps: 10 }),
			player("C", { goals: 5, apps: 8 }),
			player("B", { goals: 5, apps: 8 }),
			player("A", { goals: 4, apps: 1 }),
			player("E", { goals: 9, apps: 30 }),
		]);
		expect(l.scorers.map((p) => p.name)).toEqual(["E", "B", "C"]);
		expect(l.scorers[0]?.value).toBe(9);
	});

	it("breaks assist ties like goals", () => {
		const l = clubLeaders([
			player("X", { assists: 3, apps: 12 }),
			player("Y", { assists: 3, apps: 9 }),
		]);
		expect(l.assisters.map((p) => p.name)).toEqual(["Y", "X"]);
	});

	it("ranks ratings by mean, then more appearances, then name", () => {
		const l = clubLeaders([
			player("B", { apps: 6, ratedApps: 6, avgTenths: 72 }),
			player("A", { apps: 6, ratedApps: 6, avgTenths: 72 }),
			player("C", { apps: 9, ratedApps: 9, avgTenths: 72 }),
			player("D", { apps: 5, ratedApps: 5, avgTenths: 75.5 }),
		]);
		expect(l.ratings.map((p) => p.name)).toEqual(["D", "C", "A"]);
		expect(l.ratings[0]?.value).toBe(75.5);
	});
});

const match = (
	seasonNo: number,
	goalsFor: number,
	goalsAgainst: number,
	stage: "league" | "playoff" | "cup" = "league",
): ClubMatchRow => ({
	seasonNo,
	clubId: 3,
	step: 1,
	fixtureId: ++id,
	goalsFor,
	goalsAgainst,
	opponentClubId: 1,
	opponentName: "Opp",
	stage,
	cup: stage === "cup" ? 48 : null,
});

const season = (
	seasonNo: number,
	over: Partial<SeasonRow> = {},
): SeasonRow => ({
	seasonNo,
	coachId: 7,
	coachName: "Kowal",
	leagueApiId: 42,
	tier: 4,
	competitionName: "League Two",
	finalPlace: null,
	outcome: null,
	move: null,
	goal: "promotion",
	...over,
});

describe("seasonHistory", () => {
	it("counts 3 per win and 1 per draw from league matches only", () => {
		const rows = seasonHistory(
			[season(1, { finalPlace: 3, outcome: "met" })],
			[
				match(1, 2, 0),
				match(1, 1, 1),
				match(1, 0, 3),
				match(1, 5, 0, "playoff"),
				match(1, 4, 0, "cup"),
				match(1, 1, 1, "cup"),
				match(2, 1, 0),
			],
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.points).toBe(4);
		expect(rows[0]?.coachName).toBe("Kowal");
	});

	it("leaves the current season without a place, with points so far", () => {
		const [row] = seasonHistory([season(2)], [match(2, 1, 0)]);
		expect(row?.finalPlace).toBeNull();
		expect(row?.points).toBe(3);
		expect(row?.move).toBeNull();
	});

	it("shows moves, 'stayed' after the evaluation and null before it", () => {
		const rows = seasonHistory(
			[
				season(3, { outcome: "met", move: "relegated", finalPlace: 22 }),
				season(1, { outcome: "met", move: "promoted", finalPlace: 1 }),
				season(2, { outcome: "met", move: null, finalPlace: 9 }),
				season(4, { outcome: "exceeded", move: "playoff", finalPlace: 4 }),
				season(5, { outcome: null, move: null }),
			],
			[],
		);
		expect(rows.map((r) => [r.seasonNo, r.move, r.points])).toEqual([
			[1, "promoted", 0],
			[2, "stayed", 0],
			[3, "relegated", 0],
			[4, "playoff", 0],
			[5, null, 0],
		]);
	});

	it("names the coach of each season, not the club's current one", () => {
		const rows = seasonHistory(
			[
				season(1, { coachId: 5, coachName: "Nowak", outcome: "met" }),
				season(2),
			],
			[],
		);
		expect(rows.map((r) => [r.seasonNo, r.coachId, r.coachName])).toEqual([
			[1, 5, "Nowak"],
			[2, 7, "Kowal"],
		]);
	});

	it("handles no seasons", () => {
		expect(seasonHistory([], [])).toEqual([]);
	});
});

describe("strengthRank", () => {
	it("gives equal strength the better place", () => {
		const s = [
			{ clubId: 1, strength: 60 },
			{ clubId: 2, strength: 55 },
			{ clubId: 3, strength: 55 },
			{ clubId: 4, strength: 50 },
		];
		expect(strengthRank(s, 1)).toEqual({ rank: 1, clubs: 4 });
		expect(strengthRank(s, 2)).toEqual({ rank: 2, clubs: 4 });
		expect(strengthRank(s, 3)).toEqual({ rank: 2, clubs: 4 });
		expect(strengthRank(s, 4)).toEqual({ rank: 4, clubs: 4 });
	});

	it("is null for a club outside the list or an empty list", () => {
		expect(strengthRank([{ clubId: 1, strength: 1 }], 9)).toBeNull();
		expect(strengthRank([], 1)).toBeNull();
	});
});

const fixture = (over: Partial<FixtureRow> = {}): FixtureRow => ({
	fixtureId: ++id,
	stage: "league",
	cup: over.stage === "cup" ? 48 : null,
	playoffStage: null,
	round: 1,
	country: "England",
	totalRounds: 46,
	kickoffAt: new Date("2025-01-01T15:00:00Z"),
	home: true,
	opponentClubId: 2,
	opponentName: "Opp",
	result: null,
	...over,
});

describe("clubFixtures", () => {
	it.each([
		{ stage: "cup", cup: 143, playoffStage: null, round: 8 },
		{ stage: "playoff", cup: null, playoffStage: "semi2", round: 2 },
		{ stage: "playoff", cup: null, playoffStage: "final2", round: 4 },
		{ stage: "playoff", cup: null, playoffStage: "playout2", round: 2 },
	] as const)(
		"adds both legs from the club's side in $stage round $round",
		(tie) => {
			const leg = (home: boolean) =>
				fixture({
					...tie,
					country: "Spain",
					home,
					firstLeg: { homeGoals: 1, awayGoals: 0 },
					result: {
						homeGoals: 3,
						awayGoals: 1,
						extraTime: false,
						homePens: null,
						awayPens: null,
					},
				});
			expect(clubFixtures([leg(true)])[0]?.result?.aggregate).toEqual({
				for: 3,
				against: 2,
			});
			expect(clubFixtures([leg(false)])[0]?.result?.aggregate).toEqual({
				for: 2,
				against: 3,
			});
		},
	);

	it("keeps penalties separate from the aggregate and skips unplayed legs", () => {
		const tie = fixture({
			stage: "cup",
			cup: 143,
			round: 8,
			country: "Spain",
			firstLeg: { homeGoals: 1, awayGoals: 0 },
			result: {
				homeGoals: 2,
				awayGoals: 1,
				extraTime: true,
				homePens: 3,
				awayPens: 4,
			},
		});
		expect(clubFixtures([tie])[0]?.result).toMatchObject({
			outcome: "W",
			aggregate: { for: 2, against: 2 },
			pens: { for: 3, against: 4 },
		});
		expect(clubFixtures([{ ...tie, result: null }])[0]?.result).toBeNull();
		expect(
			clubFixtures([{ ...tie, round: 9 }])[0]?.result?.aggregate,
		).toBeUndefined();
	});

	it("orders by step, marks results from the club's side, and leaves unplayed without one", () => {
		const out = clubFixtures([
			fixture({ fixtureId: 30, round: 3 }),
			fixture({
				fixtureId: 10,
				round: 1,
				home: false,
				result: {
					homeGoals: 0,
					awayGoals: 2,
					extraTime: false,
					homePens: null,
					awayPens: null,
				},
			}),
			fixture({ fixtureId: 20, round: 2 }),
		]);
		expect(out.map((f) => f.fixtureId)).toEqual([10, 20, 30]);
		expect(out[0]?.result).toMatchObject({
			goalsFor: 2,
			goalsAgainst: 0,
			outcome: "W",
			extraTime: false,
			pens: null,
		});
		expect(out[1]?.result).toBeNull();
		expect(out[0]?.step).toBe(
			CALENDAR.positionOfLeagueStep(stepOfRound(1, 46, "England")),
		);
	});

	it("flags extra time and shootouts from the club's side; goals decide W/D/L", () => {
		const [f] = clubFixtures([
			fixture({
				stage: "playoff",
				round: 2,
				home: false,
				result: {
					homeGoals: 1,
					awayGoals: 1,
					extraTime: true,
					homePens: 3,
					awayPens: 4,
				},
			}),
		]);
		expect(f?.result).toMatchObject({
			outcome: "D",
			extraTime: true,
			pens: { for: 4, against: 3 },
		});
	});

	it("puts play-offs at their positions (63, 64), after the league (62)", () => {
		const out = clubFixtures([
			fixture({ fixtureId: 1, stage: "playoff", round: 1 }),
			fixture({ fixtureId: 2, stage: "playoff", round: 2 }),
			fixture({ fixtureId: 3, round: 46 }),
		]);
		expect(out.map((f) => [f.fixtureId, f.step])).toEqual([
			[3, 62],
			[1, 63],
			[2, 64],
		]);
	});

	it("reads the positions on the calendar of the club's country (spain-promotion-relegation p2)", () => {
		const spanish = { country: "Spain", totalRounds: 42 };
		const out = clubFixtures([
			fixture({ fixtureId: 1, stage: "playoff", round: 4, ...spanish }),
			fixture({ fixtureId: 2, stage: "playoff", round: 1, ...spanish }),
			fixture({ fixtureId: 3, round: 42, ...spanish }),
		]);
		expect(out.map((f) => [f.fixtureId, f.step])).toEqual([
			[3, 60],
			[2, 62],
			[1, 65],
		]);
	});

	it("puts a cup match at its cup position, between the league steps (league-cup p3)", () => {
		const out = clubFixtures([
			fixture({ fixtureId: 1, stage: "cup", round: 2 }),
			fixture({ fixtureId: 2, round: 6 }),
			fixture({ fixtureId: 3, round: 5 }),
		]);
		expect(out.map((f) => [f.fixtureId, f.step])).toEqual([
			[3, CALENDAR.positionOfLeagueStep(5)],
			[1, CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 2)],
			[2, CALENDAR.positionOfLeagueStep(6)],
		]);
		expect(out.map((f) => f.step)).toEqual([6, 7, 8]);
	});

	it("gives a cup match its round, extra time and the shootout from the club's side", () => {
		const [f] = clubFixtures([
			fixture({
				fixtureId: 1,
				stage: "cup",
				round: 7,
				home: false,
				result: {
					homeGoals: 1,
					awayGoals: 1,
					extraTime: true,
					homePens: 3,
					awayPens: 4,
				},
			}),
		]);
		expect(f?.stage).toBe("cup");
		expect(f?.round).toBe(7);
		expect(f?.step).toBe(CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 7));
		expect(f?.result).toEqual({
			goalsFor: 1,
			goalsAgainst: 1,
			outcome: "D",
			extraTime: true,
			pens: { for: 4, against: 3 },
		});
	});

	it("hides a cup round stored before its draw position: round 2 is listed from position 6 (cup-draw-earlier)", () => {
		const rows = [
			fixture({ fixtureId: 1, stage: "cup", round: 1, totalRounds: 0 }),
			fixture({ fixtureId: 2, stage: "cup", round: 2, totalRounds: 0 }),
		];
		const at = (step: number) =>
			clubFixtures(rows, step).map((f) => f.fixtureId);
		expect(at(CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 1))).toEqual([1]);
		expect(at(CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 2) - 3)).toEqual([1]);
		expect(at(CALENDAR.cupDrawPosition(LEAGUE_CUP_ID, 2) - 1)).toEqual([1]);
		expect(at(CALENDAR.cupDrawPosition(LEAGUE_CUP_ID, 2))).toEqual([1, 2]);
		expect(at(CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 2))).toEqual([1, 2]);
		expect(clubFixtures(rows)).toHaveLength(2);
	});

	it("leaves out a round whose draw is not seen yet, never a league match (screen-pack-3 p3)", () => {
		const rows = [
			fixture({ fixtureId: 1, stage: "cup", round: 1, totalRounds: 0 }),
			fixture({ fixtureId: 2, stage: "cup", round: 2, totalRounds: 0 }),
			fixture({ fixtureId: 3, round: 2 }),
		];
		const ids = (step: number, pending: ReadonlySet<string>) =>
			clubFixtures(rows, step, pending)
				.map((f) => f.fixtureId)
				.sort();
		const pending = new Set([drawKey(LEAGUE_CUP_ID, 2)]);
		const d2 = CALENDAR.cupDrawPosition(LEAGUE_CUP_ID, 2);
		expect(ids(d2, pending)).toEqual([1, 3]);
		expect(ids(d2, new Set())).toEqual([1, 2, 3]);
		// The reveal position still counts.
		expect(ids(d2 - 1, new Set())).toEqual([1, 3]);
		const d = assembleClubDashboard({
			club: { ...clubRow, revealPosition: d2, pendingDraws: pending },
			table: null,
			fixtures: rows,
			squad: [],
			strengths: [],
			matches: [],
			seasons: [],
		});
		expect(d.fixtures.map((f) => f.fixtureId).sort()).toEqual([1, 3]);
	});

	it("is empty without fixtures", () => {
		expect(clubFixtures([])).toEqual([]);
	});
});

const clubRow: ClubRow = {
	clubId: 5,
	name: "Club",
	code: "CLB",
	logoUrl: null,
	seasonNo: 2,
	revealPosition: 1,
	league: {
		competitionSeasonId: 1,
		name: "League Two",
		leagueApiId: 42,
		tier: 4,
	},
	coach: { coachId: 7, name: "", isHuman: false },
};

describe("assembleClubDashboard", () => {
	it("puts the parts together", () => {
		const d = assembleClubDashboard({
			club: clubRow,
			table: null,
			fixtures: [fixture()],
			squad: [
				player("B", { position: "Attacker", goals: 2, apps: 3 }),
				player("A", { position: "Goalkeeper" }),
			],
			strengths: [
				{ clubId: 5, strength: 50.5 },
				{ clubId: 6, strength: 60 },
			],
			matches: [match(1, 1, 0)],
			seasons: [season(1, { outcome: "met", finalPlace: 2 })],
		});
		expect(d.header).toMatchObject({
			clubId: 5,
			strength: 50.5,
			strengthRank: { rank: 2, clubs: 2 },
		});
		expect(d.header.coach?.coachId).toBe(7);
		expect(d.squad.map((p) => p.name)).toEqual(["A", "B"]);
		expect(d.leaders.scorers.map((p) => p.name)).toEqual(["B"]);
		expect(d.seasons[0]).toMatchObject({ points: 3, move: "stayed" });
		expect(d.fixtures).toHaveLength(1);
	});

	it("counts a player who left in the leaders but not in the squad", () => {
		const gone = player("Gone", { goals: 7, assists: 2, apps: 15 });
		const stays = player("Stays", { goals: 1, apps: 20 });
		const d = assembleClubDashboard({
			club: clubRow,
			table: null,
			fixtures: [],
			squad: [stays],
			appearances: [gone, stays],
			strengths: [],
			matches: [],
			seasons: [],
		});
		expect(d.squad.map((p) => p.name)).toEqual(["Stays"]);
		expect(d.leaders.scorers.map((p) => [p.name, p.value])).toEqual([
			["Gone", 7],
			["Stays", 1],
		]);
		expect(d.leaders.assisters.map((p) => p.name)).toEqual(["Gone"]);
		expect(d.transfers).toEqual({ arrivals: [], departures: [] });
	});

	it("lists the academy players and retirements of the season, best first", () => {
		const row = (over: Partial<GenerationRow>): GenerationRow => ({
			seasonNo: 2,
			kind: "joined",
			playerId: 1,
			playerName: "A",
			position: "Defender",
			clubId: 5,
			clubName: "Club",
			age: 17,
			overall: 30,
			potentialStars: 3,
			...over,
		});
		const old = { kind: "retired", age: 36, potentialStars: null } as const;
		const rows = {
			club: clubRow,
			table: null,
			fixtures: [],
			squad: [],
			strengths: [],
			matches: [],
			seasons: [],
		};
		const d = assembleClubDashboard({
			...rows,
			generations: [
				row({ playerId: 1 }),
				row({ playerId: 2, ...old }),
				row({ playerId: 3, overall: 41 }),
				row({ playerId: 4, ...old, overall: 55 }),
			],
		});
		expect(d.generations.joined.map((r) => r.playerId)).toEqual([3, 1]);
		expect(d.generations.retired.map((r) => r.playerId)).toEqual([4, 2]);
		expect(assembleClubDashboard(rows).generations).toEqual({
			joined: [],
			retired: [],
		});
	});

	it("lists the coaches of a club that changed its coach", () => {
		const d = assembleClubDashboard({
			club: clubRow,
			table: null,
			fixtures: [],
			squad: [],
			strengths: [],
			matches: [],
			seasons: [],
			spells: [
				{
					coachId: 7,
					coachName: "New",
					clubId: 5,
					clubName: "C",
					fromSeason: 1,
					fromPosition: 25,
					toSeason: null,
					toPosition: null,
					endReason: null,
				},
				{
					coachId: 3,
					coachName: "Old",
					clubId: 5,
					clubName: "C",
					fromSeason: 1,
					fromPosition: 1,
					toSeason: 1,
					toPosition: 24,
					endReason: "sacked",
				},
			],
		});
		expect(d.coaches).toEqual([
			{
				coachId: 3,
				name: "Old",
				fromSeason: 1,
				toSeason: 1,
				endReason: "sacked",
			},
			{
				coachId: 7,
				name: "New",
				fromSeason: 1,
				toSeason: null,
				endReason: null,
			},
		]);
	});

	it("copes with empty data and no league", () => {
		const d = assembleClubDashboard({
			club: { ...clubRow, league: null },
			table: null,
			fixtures: [],
			squad: [],
			strengths: [],
			matches: [],
			seasons: [],
		});
		expect(d.header.strength).toBe(0);
		expect(d.header.strengthRank).toBeNull();
		expect(d.squad).toEqual([]);
		expect(d.leaders).toEqual({ scorers: [], assisters: [], ratings: [] });
		expect(d.seasons).toEqual([]);
		expect(d.fixtures).toEqual([]);
		expect(d.coaches).toEqual([]);
	});
});

const storedAttributes = (): PlayerAttributes => {
	const values = {
		...Object.fromEntries(ATTRIBUTE_IDS.map((a, i) => [a, 40 + i])),
		class: 77,
	} as unknown as PlayerAttributes["values"];
	return {
		playerId: 1,
		name: "P",
		clubId: 5,
		position: "Attacker",
		minutes: 0,
		attack: 61.5,
		creativity: 52,
		defense: 33,
		goalkeeping: 10,
		discipline: 48,
		overall: 55.5,
		values,
		heightCm: null,
	};
};

const baseOf = (over: Partial<Parameters<typeof squadPlayer>[0]> = {}) => ({
	playerId: 1,
	name: "P",
	position: "Attacker" as const,
	apps: 3,
	minutes: 270,
	goals: 1,
	assists: 0,
	ratedApps: 3,
	avgTenths: 68,
	nationality: "England",
	birthDate: "2000-01-15",
	...over,
});

describe("squadPlayer", () => {
	it("maps age, nationality code, aggregates and a fresh state as fully fit", () => {
		const p = squadPlayer(baseOf(), storedAttributes(), undefined, 1);
		expect(p.age).toBe(24);
		expect(p.nationalityCode).toBe("GB-ENG");
		expect(p.overall).toBe(55.5);
		expect(p.attack).toBe(61.5);
		expect(p.fitness).toBe(100);
		expect(p.unavailable).toBeNull();
		expect(p).not.toHaveProperty("birthDate");
	});

	it("copies the 18 visible attributes and never the hidden class", () => {
		const p = squadPlayer(baseOf(), storedAttributes(), undefined, 1);
		expect(Object.keys(p.values)).toHaveLength(18);
		expect(Object.keys(p.values)).toEqual([...ATTRIBUTE_IDS]);
		expect(p.values).not.toHaveProperty("class");
	});

	it("gives a prospect stars and never the raw potential", () => {
		const attributes = { ...storedAttributes(), potential: 62.3 };
		const at = (birthDate: string | null) =>
			squadPlayer(baseOf({ birthDate }), attributes, undefined, 1);
		// 23 on 1 July 2024, then 24 and an unknown date (27).
		expect(at("2001-01-15").potentialStars).toBe(4);
		expect(at("2000-01-15").potentialStars).toBeNull();
		expect(at(null).potentialStars).toBeNull();
		expect(
			squadPlayer(
				baseOf({ birthDate: "2006-01-15" }),
				storedAttributes(),
				undefined,
				1,
			).potentialStars,
		).toBeNull();
		expect(at("2001-01-15")).not.toHaveProperty("potential");
	});

	it("reports an injury before a suspension and tired fitness at the next kickoff", () => {
		const injured = squadPlayer(
			baseOf(),
			storedAttributes(),
			{ ...freshState(), injuredFor: 3, suspendedFor: 1 },
			1,
		);
		expect(injured.unavailable).toEqual({ kind: "injury", matches: 3 });
		const banned = squadPlayer(
			baseOf(),
			storedAttributes(),
			{ ...freshState(), suspendedFor: 2, fitness: 50 },
			1,
		);
		expect(banned.unavailable).toEqual({ kind: "suspension", matches: 2 });
		expect(banned.fitness).toBeGreaterThanOrEqual(50);
		expect(banned.fitness).toBeLessThanOrEqual(100);
	});

	it("assumes the age of an unknown birth date, keeps null for the nationality", () => {
		const p = squadPlayer(
			baseOf({ birthDate: null, nationality: null }),
			storedAttributes(),
			undefined,
			1,
		);
		expect(p.age).toBe(27);
		expect(p.nationalityCode).toBeNull();
	});
});

describe("tableStandingOf and leagueTable", () => {
	const standings = buildStandings({
		clubs: [
			{ clubId: 5, name: "A", code: null, logoUrl: null, country: null },
			{ clubId: 6, name: "B", code: null, logoUrl: null, country: null },
		],
		fixtures: [{ fixtureId: 1, round: 1, homeClubId: 5, awayClubId: 6 }],
		results: [{ fixtureId: 1, homeGoals: 2, awayGoals: 0 }],
		goals: [],
	});

	it("finds the club in the table and returns null for an absent club", () => {
		expect(tableStandingOf(standings, 5)).toMatchObject({
			position: 1,
			clubs: 2,
		});
		expect(tableStandingOf(standings, 6)?.position).toBe(2);
		expect(tableStandingOf(standings, 99)).toBeNull();
	});

	const rows = {
		club: clubRow,
		table: null,
		fixtures: [],
		squad: [],
		strengths: [],
		matches: [],
		seasons: [],
	};

	it("carries the full standings and one zone per position", () => {
		const d = assembleClubDashboard({ ...rows, standings });
		expect(d.leagueTable?.standings).toBe(standings);
		expect(d.leagueTable?.zones).toHaveLength(2);
	});

	it("has no league table without a league or without standings", () => {
		expect(
			assembleClubDashboard({ ...rows, standings }).leagueTable,
		).not.toBeNull();
		expect(
			assembleClubDashboard({
				...rows,
				club: { ...clubRow, league: null },
				standings: null,
			}),
		).toMatchObject({ leagueTable: null, table: null });
		expect(assembleClubDashboard(rows).leagueTable).toBeNull();
	});
});
