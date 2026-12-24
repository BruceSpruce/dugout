import { describe, expect, it } from "vitest";

import { leagueTable } from "~/engine/club-strength";
import { createRng } from "~/engine/rng";
import {
	buildStandings,
	type StandingsClub,
	type StandingsFixture,
	type StandingsGoal,
	type StandingsResult,
} from "./standings";

const club = (clubId: number, name: string): StandingsClub => ({
	clubId,
	name,
	code: null,
	logoUrl: null,
	country: null,
});

const A = club(1, "Alpha");
const B = club(2, "Bravo");
const C = club(3, "Charlie");
const D = club(4, "Delta");
const CLUBS = [A, B, C, D];

let nextId = 100;
function fx(round: number, home: StandingsClub, away: StandingsClub) {
	return {
		fixtureId: nextId++,
		round,
		homeClubId: home.clubId,
		awayClubId: away.clubId,
	} satisfies StandingsFixture;
}

const res = (
	f: StandingsFixture,
	homeGoals: number,
	awayGoals: number,
): StandingsResult => ({ fixtureId: f.fixtureId, homeGoals, awayGoals });

const goal = (
	f: StandingsFixture,
	minute: number,
	side: "home" | "away",
	playerId: number | null = null,
	playerName: string | null = null,
): StandingsGoal => ({
	fixtureId: f.fixtureId,
	minute,
	side,
	playerId,
	playerName,
});

describe("buildStandings — table", () => {
	it("orders table.all exactly like leagueTable on the same results", () => {
		const rng = createRng(42);
		const clubs = Array.from({ length: 10 }, (_, i) =>
			club(i + 1, `Club ${String.fromCharCode(74 - (i % 5))}${i}`),
		);
		const fixtures: StandingsFixture[] = [];
		const results: StandingsResult[] = [];
		let round = 1;
		for (const h of clubs) {
			for (const a of clubs) {
				if (h === a) continue;
				const f = fx(round++, h, a);
				fixtures.push(f);
				results.push(res(f, Math.floor(rng() * 4), Math.floor(rng() * 3)));
			}
		}
		const s = buildStandings({ clubs, fixtures, results, goals: [] });
		const byId = new Map(fixtures.map((f) => [f.fixtureId, f]));
		const reference = leagueTable(
			results.map((r) => {
				const f = byId.get(r.fixtureId);
				if (!f) throw new Error("fixture");
				return { ...r, homeClubId: f.homeClubId, awayClubId: f.awayClubId };
			}),
			clubs,
		);
		expect(s.table.all.map((r) => [r.clubId, r.points, r.goalDiff])).toEqual(
			reference.map((r) => [r.clubId, r.points, r.goalDiff]),
		);
		expect(s.table.all.map((r) => r.position)).toEqual(
			reference.map((r) => r.position),
		);
	});

	it("splits home and away and counts W/D/L, goals and points", () => {
		const f1 = fx(1, A, B);
		const f2 = fx(2, C, A);
		const f3 = fx(3, A, D);
		const s = buildStandings({
			clubs: CLUBS,
			fixtures: [f1, f2, f3],
			results: [res(f1, 2, 0), res(f2, 1, 1), res(f3, 0, 3)],
			goals: [],
		});
		const all = s.table.all.find((r) => r.clubId === A.clubId);
		const home = s.table.home.find((r) => r.clubId === A.clubId);
		const away = s.table.away.find((r) => r.clubId === A.clubId);
		expect(all).toMatchObject({
			played: 3,
			won: 1,
			drawn: 1,
			lost: 1,
			goalsFor: 3,
			goalsAgainst: 4,
			goalDiff: -1,
			points: 4,
		});
		expect(home).toMatchObject({ played: 2, won: 1, lost: 1, points: 3 });
		expect(away).toMatchObject({ played: 1, drawn: 1, points: 1 });
		// The away table only ranks away matches: Delta (one away win... none) vs Bravo (lost away).
		expect(s.table.away.map((r) => r.position)).toEqual([1, 2, 3, 4]);
		expect(s.table.away[0]?.clubId).toBe(D.clubId);
	});
});

describe("buildStandings — form and next", () => {
	const rounds = [
		[2, 0],
		[0, 0],
		[0, 1],
		[3, 1],
		[1, 1],
		[0, 2],
	] as const;
	// Alpha alternates home (odd rounds) and away (even rounds) against Bravo.
	const fixtures = rounds.map((_, i) =>
		i % 2 === 0 ? fx(i + 1, A, B) : fx(i + 1, B, A),
	);
	const results = rounds.map(([a, b], i) => {
		const f = fixtures[i] as StandingsFixture;
		return i % 2 === 0 ? res(f, a, b) : res(f, b, a);
	});

	it("keeps the 5 latest results, newest first, per filter", () => {
		const s = buildStandings({
			clubs: [A, B],
			fixtures,
			results,
			goals: [],
		});
		const all = s.table.all.find((r) => r.clubId === A.clubId);
		// Rounds 6..2 from Alpha's side: L D W L D.
		expect(all?.form).toEqual(["L", "D", "W", "L", "D"]);
		const home = s.table.home.find((r) => r.clubId === A.clubId);
		// Home rounds 5, 3, 1: D L W.
		expect(home?.form).toEqual(["D", "L", "W"]);
		const away = s.table.away.find((r) => r.clubId === A.clubId);
		// Away rounds 6, 4, 2: L W D.
		expect(away?.form).toEqual(["L", "W", "D"]);
		expect(all?.next).toBe(false);
		expect(all?.nextMatch).toBeNull();
	});

	it("names both clubs and the score of every form match, home side first", () => {
		const s = buildStandings({
			clubs: [A, B],
			fixtures,
			results,
			goals: [],
		});
		const all = s.table.all.find((r) => r.clubId === A.clubId);
		// Round 6: Bravo at home 2:0 (Alpha lost 0:2); round 5: Alpha at home 1:1.
		expect(all?.formMatches.slice(0, 2)).toEqual([
			{
				home: B.name,
				away: A.name,
				homeClubId: B.clubId,
				awayClubId: A.clubId,
				homeGoals: 2,
				awayGoals: 0,
			},
			{
				home: A.name,
				away: B.name,
				homeClubId: A.clubId,
				awayClubId: B.clubId,
				homeGoals: 1,
				awayGoals: 1,
			},
		]);
		expect(all?.formMatches).toHaveLength(all?.form.length ?? -1);
	});

	it("shows '?' only when the next match fits the filter", () => {
		const s = buildStandings({
			clubs: [A, B],
			fixtures,
			results,
			goals: [],
			nextFixtures: [
				{ homeClubId: A.clubId, awayClubId: B.clubId },
				{ homeClubId: B.clubId, awayClubId: A.clubId },
			],
		});
		const pick = (f: "all" | "home" | "away", id: number) =>
			s.table[f].find((r) => r.clubId === id)?.next;
		expect(pick("all", A.clubId)).toBe(true);
		expect(pick("home", A.clubId)).toBe(true);
		expect(pick("away", A.clubId)).toBe(false);
		expect(pick("home", B.clubId)).toBe(false);
		expect(pick("away", B.clubId)).toBe(true);
		expect(s.table.all.find((r) => r.clubId === B.clubId)?.nextMatch).toEqual({
			home: A.name,
			away: B.name,
			homeClubId: A.clubId,
			awayClubId: B.clubId,
		});
		expect(
			s.table.away.find((r) => r.clubId === A.clubId)?.nextMatch,
		).toBeNull();
	});
});

describe("buildStandings — form table", () => {
	it("counts only the last 5 matches of the filter and sorts by them", () => {
		// 8 rounds against C/D: Alpha wins rounds 1-5 then loses 6-8; Bravo loses 1-3 then wins 4-8.
		const fixtures: StandingsFixture[] = [];
		const results: StandingsResult[] = [];
		for (let round = 1; round <= 8; round++) {
			const a = fx(round, A, C);
			const b = fx(round, B, D);
			fixtures.push(a, b);
			results.push(res(a, round <= 5 ? 2 : 0, round <= 5 ? 0 : 1));
			results.push(res(b, round <= 3 ? 0 : 3, round <= 3 ? 1 : 0));
		}
		const s = buildStandings({ clubs: CLUBS, fixtures, results, goals: [] });
		const row = (t: "table" | "formTable", c: StandingsClub) =>
			s[t].all.find((r) => r.clubId === c.clubId);

		// Whole season: both 15 pts (5W 3L); Bravo ahead on goal difference (15:3 vs 10:3).
		expect(row("table", A)).toMatchObject({ played: 8, won: 5, points: 15 });
		expect(row("table", B)).toMatchObject({ played: 8, won: 5, points: 15 });
		expect(row("table", B)?.position).toBeLessThan(
			row("table", A)?.position ?? 0,
		);

		// Last 5 (rounds 4-8): Alpha 2W 3L = 6 pts, 4:3; Bravo 5W = 15 pts, 15:0.
		expect(row("formTable", A)).toMatchObject({
			played: 5,
			won: 2,
			lost: 3,
			points: 6,
			goalsFor: 4,
			goalsAgainst: 3,
		});
		expect(row("formTable", B)).toMatchObject({
			played: 5,
			won: 5,
			points: 15,
			goalsFor: 15,
			goalsAgainst: 0,
			position: 1,
		});
		// C lost to Alpha in rounds 4-5 and won 6-8: 9 pts, ahead of Alpha in the form table only.
		expect(row("formTable", C)?.points).toBe(9);
		expect(row("formTable", C)?.position).toBeLessThan(
			row("formTable", A)?.position ?? 0,
		);
		expect(row("table", A)?.position).toBeLessThan(
			row("table", C)?.position ?? 0,
		);
		// The form strip itself is the same in both tables.
		expect(row("formTable", A)?.form).toEqual(row("table", A)?.form);
	});

	it("takes the last 5 home matches for the home filter", () => {
		const fixtures: StandingsFixture[] = [];
		const results: StandingsResult[] = [];
		for (let round = 1; round <= 12; round++) {
			const f = round % 2 ? fx(round, A, B) : fx(round, B, A);
			fixtures.push(f);
			results.push(res(f, 1, 0));
		}
		const s = buildStandings({ clubs: [A, B], fixtures, results, goals: [] });
		const home = s.formTable.home.find((r) => r.clubId === A.clubId);
		expect(home).toMatchObject({ played: 5, won: 5, points: 15 });
		const away = s.formTable.away.find((r) => r.clubId === A.clubId);
		expect(away).toMatchObject({ played: 5, lost: 5, points: 0 });
	});
});

describe("buildStandings — over/under", () => {
	it("counts over/under on 0.5 and 2.5 and sorts by over share", () => {
		const f1 = fx(1, A, B); // 0:0
		const f2 = fx(2, B, A); // 2:1
		const f3 = fx(3, C, D); // 3:3
		const s = buildStandings({
			clubs: CLUBS,
			fixtures: [f1, f2, f3],
			results: [res(f1, 0, 0), res(f2, 2, 1), res(f3, 3, 3)],
			goals: [],
		});
		const at = (t: number) =>
			s.overUnder.all.find((o) => o.threshold === t)?.rows ?? [];
		const a05 = at(0.5).find((r) => r.clubId === A.clubId);
		expect(a05).toEqual({
			clubId: A.clubId,
			played: 2,
			over: 1,
			under: 1,
			goalsTotal: 3,
		});
		const a25 = at(2.5).find((r) => r.clubId === A.clubId);
		expect(a25).toMatchObject({ over: 1, under: 1 });
		// 2.5: Charlie and Delta 1/1, Alpha and Bravo 1/2; ties by name.
		expect(at(2.5).map((r) => r.clubId)).toEqual([
			C.clubId,
			D.clubId,
			A.clubId,
			B.clubId,
		]);
		const b25home = s.overUnder.home
			.find((o) => o.threshold === 2.5)
			?.rows.find((r) => r.clubId === B.clubId);
		expect(b25home).toMatchObject({ played: 1, over: 1, under: 0 });
	});
});

describe("buildStandings — HT/FT and data completeness", () => {
	it("counts a goal in minute 45 towards half time, minute 46 not", () => {
		const f1 = fx(1, A, B); // 1:1, Alpha 45', Bravo 46' → HT W, FT D
		const f2 = fx(2, B, A); // 0:1, Alpha 46' → HT D, FT W (Alpha)
		const s = buildStandings({
			clubs: [A, B],
			fixtures: [f1, f2],
			results: [res(f1, 1, 1), res(f2, 0, 1)],
			goals: [goal(f1, 45, "home"), goal(f1, 46, "away"), goal(f2, 46, "away")],
		});
		const a = s.htft.all.find((r) => r.clubId === A.clubId);
		expect(a?.played).toBe(2);
		expect(a?.counts.WD).toBe(1);
		expect(a?.counts.DW).toBe(1);
		const b = s.htft.all.find((r) => r.clubId === B.clubId);
		expect(b?.counts.LD).toBe(1);
		expect(b?.counts.DL).toBe(1);
		const aHome = s.htft.home.find((r) => r.clubId === A.clubId);
		expect(aHome).toMatchObject({ played: 1 });
		expect(aHome?.counts.WD).toBe(1);
		expect(s.dataFromRound).toBeNull();
	});

	it("treats 0:0 without goals as complete and 2:1 without goals as incomplete", () => {
		const f1 = fx(1, A, B); // 2:1, no goal rows (old round)
		const f2 = fx(2, C, D); // 2:1, no goal rows (old round)
		const f3 = fx(3, A, C); // 0:0, no goal rows → complete
		const f4 = fx(4, B, D); // 1:0 with its goal → complete
		const s = buildStandings({
			clubs: CLUBS,
			fixtures: [f1, f2, f3, f4],
			results: [res(f1, 2, 1), res(f2, 2, 1), res(f3, 0, 0), res(f4, 1, 0)],
			goals: [goal(f4, 10, "home", 7, "Kane")],
		});
		const a = s.htft.all.find((r) => r.clubId === A.clubId);
		expect(a?.played).toBe(1);
		expect(a?.counts.DD).toBe(1);
		expect(s.dataFromRound).toBe(3);
		// The table still counts every result.
		expect(s.table.all.find((r) => r.clubId === A.clubId)?.played).toBe(2);
	});
});

describe("buildStandings — scorers", () => {
	it("ranks by goals then name, shares the rank on ties, skips unknown scorers", () => {
		const f1 = fx(1, A, B);
		const f2 = fx(2, B, A);
		const s = buildStandings({
			clubs: [A, B],
			fixtures: [f1, f2],
			results: [res(f1, 3, 1), res(f2, 1, 1)],
			goals: [
				goal(f1, 10, "home", 11, "Zola"),
				goal(f1, 20, "home", 11, "Zola"),
				goal(f1, 30, "home", 12, "Adams"),
				goal(f1, 40, "away", 21, "Bergkamp"),
				goal(f2, 50, "home", null),
				goal(f2, 60, "away", 12, "Adams"),
			],
		});
		expect(s.scorers).toEqual([
			{ rank: 1, playerId: 12, name: "Adams", clubId: A.clubId, goals: 2 },
			{ rank: 1, playerId: 11, name: "Zola", clubId: A.clubId, goals: 2 },
			{ rank: 3, playerId: 21, name: "Bergkamp", clubId: B.clubId, goals: 1 },
		]);
	});

	it("lists a player with two clubs once, under the club of his latest goal by round", () => {
		const early = fx(1, A, B);
		const late = fx(2, C, D);
		const goals = [
			goal(late, 10, "home", 11, "Mover"),
			goal(early, 20, "home", 11, "Mover"),
			goal(early, 30, "away", 21, "Stayer"),
		];
		const s = buildStandings({
			clubs: CLUBS,
			fixtures: [early, late],
			results: [res(early, 1, 1), res(late, 1, 0)],
			goals,
		});
		expect(s.scorers).toEqual([
			{ rank: 1, playerId: 11, name: "Mover", clubId: C.clubId, goals: 2 },
			{ rank: 2, playerId: 21, name: "Stayer", clubId: B.clubId, goals: 1 },
		]);
	});
});
