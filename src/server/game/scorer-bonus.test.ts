import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { matchWeight } from "~/engine/coach-points";
import {
	awardScorerBonus,
	type ScorerGoalRow,
	type ScorerList,
	scorerBonusPlayers,
	scorerDeltasOf,
	scorerListsOf,
} from "./scorer-bonus";
import type { StandingsGoal } from "./standings";

/** One fixture per club pair (club 1 at home), goals of `scorers`: playerId → [clubId, goals]. */
function listOf(
	tier: number,
	scorers: Record<number, [club: number, goals: number]>,
	leagueApiId = 40,
): ScorerList {
	const fixtures = [
		{ fixtureId: 1, round: 1, homeClubId: 1, awayClubId: 2 },
		{ fixtureId: 2, round: 1, homeClubId: 3, awayClubId: 4 },
		{ fixtureId: 3, round: 1, homeClubId: 5, awayClubId: 6 },
	];
	const goals: StandingsGoal[] = [];
	for (const [player, [club, n]] of Object.entries(scorers)) {
		const fixture = fixtures.find(
			(f) => f.homeClubId === club || f.awayClubId === club,
		);
		if (!fixture) throw new Error(`no fixture for club ${club}`);
		for (let i = 0; i < n; i++) {
			goals.push({
				fixtureId: fixture.fixtureId,
				minute: 10 + i,
				side: fixture.homeClubId === club ? "home" : "away",
				playerId: Number(player),
				playerName: `P${player}`,
			});
		}
	}
	return { tier, leagueApiId, fixtures, goals };
}

const deltaOf = (
	deltas: ReturnType<typeof scorerDeltasOf>,
	coachId: number,
	clubId: number,
) => deltas.find((d) => d.coachId === coachId && d.clubId === clubId)?.delta;

describe("scorerDeltasOf", () => {
	const league = listOf(2, {
		101: [1, 9],
		102: [2, 8],
		103: [3, 7],
		104: [1, 6],
		105: [5, 5],
		106: [6, 1],
	});
	const w2 = matchWeight(2);

	it("gives a whole-season coach the award of his club's scorer", () => {
		const deltas = scorerDeltasOf([league], [{ coachId: 20, clubId: 2 }]);
		expect(deltaOf(deltas, 20, 2)).toBeCloseTo(40 * w2);
	});

	it("sums two scorers of one coach", () => {
		const deltas = scorerDeltasOf([league], [{ coachId: 10, clubId: 1 }]);
		expect(deltaOf(deltas, 10, 1)).toBeCloseTo((50 + 20) * w2);
	});

	it("gives nothing to a club without a whole-season coach", () => {
		// Club 3 (place 3) has no whole-season seat (winter change): no row gets its points.
		const deltas = scorerDeltasOf(
			[league],
			[
				{ coachId: 10, clubId: 1 },
				{ coachId: 50, clubId: 5 },
			],
		);
		expect(deltas.map((d) => d.clubId).sort()).toEqual([1, 5]);
		expect(deltaOf(deltas, 50, 5)).toBeCloseTo(10 * w2);
	});

	it("leaves a seat without a top-5 scorer at 0", () => {
		const deltas = scorerDeltasOf([league], [{ coachId: 60, clubId: 6 }]);
		expect(deltaOf(deltas, 60, 6)).toBe(0);
	});

	it("sums league and cup awards into one row", () => {
		const cup = listOf(1, { 102: [2, 3] });
		const deltas = scorerDeltasOf([league, cup], [{ coachId: 20, clubId: 2 }]);
		expect(deltas).toHaveLength(1);
		expect(deltaOf(deltas, 20, 2)).toBeCloseTo(40 * w2 + 50 * matchWeight(1));
	});
});

describe("scorer bonus of a player with two clubs", () => {
	it("goes to the coach of the club of his latest goal", () => {
		const list = listOf(2, { 101: [1, 4] });
		list.fixtures.push({
			fixtureId: 4,
			round: 2,
			homeClubId: 3,
			awayClubId: 5,
		});
		list.goals.push({
			fixtureId: 4,
			minute: 5,
			side: "home",
			playerId: 101,
			playerName: "P101",
		});
		const deltas = scorerDeltasOf(
			[list],
			[
				{ coachId: 10, clubId: 1 },
				{ coachId: 30, clubId: 3 },
			],
		);
		expect(deltaOf(deltas, 10, 1)).toBe(0);
		expect(deltaOf(deltas, 30, 3)).toBeCloseTo(50 * matchWeight(2));
		expect(scorerBonusPlayers([list], 3)).toMatchObject([
			{ playerId: 101, goals: 5 },
		]);
	});
});

describe("scorerBonusPlayers", () => {
	const league = listOf(2, {
		101: [1, 9],
		102: [2, 8],
		103: [3, 7],
		104: [1, 6],
		105: [5, 5],
		106: [6, 1],
	});
	const w2 = matchWeight(2);

	it("returns only the club's awarded players with rank, goals and points", () => {
		expect(scorerBonusPlayers([league], 1)).toEqual([
			{
				playerId: 101,
				name: "P101",
				leagueApiId: 40,
				rank: 1,
				goals: 9,
				points: 50 * w2,
			},
			{
				playerId: 104,
				name: "P104",
				leagueApiId: 40,
				rank: 4,
				goals: 6,
				points: 20 * w2,
			},
		]);
	});

	it("splits the points of tied ranks like scorerAwards", () => {
		const tied = listOf(2, { 101: [1, 5], 102: [2, 5], 103: [3, 2] });
		const players = scorerBonusPlayers([tied], 2);
		expect(players).toHaveLength(1);
		expect(players[0]).toMatchObject({ rank: 1, goals: 5 });
		expect(players[0]?.points).toBeCloseTo(((50 + 40) / 2) * w2);
	});

	it("lists the awards of a league and of the cup", () => {
		const cup = listOf(1, { 102: [2, 3] }, 48);
		const players = scorerBonusPlayers([league, cup], 2);
		expect(players.map((p) => p.leagueApiId)).toEqual([40, 48]);
		expect(players[1]?.points).toBeCloseTo(50 * matchWeight(1));
	});

	it("sums to the delta of scorerDeltasOf for the club", () => {
		const cup = listOf(1, { 102: [2, 3], 104: [1, 1] }, 48);
		for (const clubId of [1, 2, 3, 5]) {
			const sum = scorerBonusPlayers([league, cup], clubId).reduce(
				(n, p) => n + p.points,
				0,
			);
			const [d] = scorerDeltasOf([league, cup], [{ coachId: 9, clubId }]);
			expect(sum).toBeCloseTo(d?.delta ?? Number.NaN, 9);
		}
	});

	it("gives a club without awards an empty list", () => {
		expect(scorerBonusPlayers([league], 6)).toEqual([]);
		expect(scorerBonusPlayers([league], 99)).toEqual([]);
	});
});

describe("scorerListsOf (fa-cup p2)", () => {
	const goal = (
		competitionSeasonId: number,
		stage: "league" | "cup",
		tier: number,
		leagueApiId: number,
		fixtureId: number,
		playerId: number,
	): ScorerGoalRow => ({
		competition_season_id: competitionSeasonId,
		stage,
		tier,
		league_api_id: leagueApiId,
		fixture_id: fixtureId,
		round: 1,
		home_club_id: 1,
		away_club_id: 2,
		minute: 10,
		side: "home",
		player_id: playerId,
		player_name: `P${playerId}`,
	});

	it("a super cup has no list (super-cups p1)", () => {
		const lists = scorerListsOf([
			goal(40, "cup", 1, 528, 1, 101),
			goal(50, "cup", 1, 556, 2, 101),
			goal(30, "cup", 1, 45, 3, 101),
		]);
		expect(lists.map((l) => l.leagueApiId)).toEqual([45]);
	});

	it("two cups in one season: two cup lists, each tier 1 with its own top 5", () => {
		const lists = scorerListsOf([
			goal(10, "league", 5, 900001, 1, 101),
			goal(20, "cup", 1, 48, 2, 101),
			goal(30, "cup", 1, 45, 3, 101),
			goal(30, "cup", 1, 45, 4, 102),
		]);
		expect(lists.map((l) => [l.leagueApiId, l.tier])).toEqual([
			[900001, 5],
			[48, 1],
			[45, 1],
		]);
		expect(lists[2]?.fixtures).toHaveLength(2);
		// A pool scorer (club 1) earns in each cup list at tier-1 weight.
		const deltas = scorerDeltasOf(lists, [{ coachId: 9, clubId: 1 }]);
		const cupOnly = scorerDeltasOf(lists.slice(1), [{ coachId: 9, clubId: 1 }]);
		expect(cupOnly[0]?.delta).toBeGreaterThan(
			scorerDeltasOf([lists[1] as ScorerList], [{ coachId: 9, clubId: 1 }])[0]
				?.delta ?? 0,
		);
		expect(deltas[0]?.delta).toBeGreaterThan(cupOnly[0]?.delta ?? 0);
	});
});

describe("awardScorerBonus (super-cups p1)", () => {
	it("a whole season is a spell from its summer, at position 0 or 1", async () => {
		const queries: { sql: string; params: unknown[] }[] = [];
		const tx = {
			execute: async (q: SQL) => {
				queries.push(new PgDialect().sqlToQuery(q));
				return [];
			},
		} as unknown as Parameters<typeof awardScorerBonus>[0];
		expect(await awardScorerBonus(tx, 7, 2)).toBe(0);
		const spells = queries.find((q) => q.sql.includes("coach_spell"));
		expect(spells?.sql).toMatch(/from_season = \$3 and from_position <= \$4/);
		expect(spells?.params).toEqual([7, 2, 2, 1, 2]);
	});
});
