import { describe, expect, it } from "vitest";

import { type LeagueAggregate, leagueRows } from "./leagues";

const agg = (over: Partial<LeagueAggregate>): LeagueAggregate => ({
	competitionSeasonId: 1,
	leagueApiId: 39,
	name: "Premier League",
	country: "England",
	season: 2024,
	clubCount: 20,
	clubsWithSquad: 20,
	squadSource: "generated",
	ready: false,
	...over,
});

describe("leagueRows", () => {
	it("is playable only when every club has a squad", () => {
		const rows = leagueRows([
			agg({ competitionSeasonId: 1 }),
			agg({ competitionSeasonId: 2, leagueApiId: 40, clubsWithSquad: 19 }),
			agg({ competitionSeasonId: 3, leagueApiId: 140, clubsWithSquad: 0 }),
			agg({
				competitionSeasonId: 4,
				leagueApiId: 78,
				clubCount: 0,
				clubsWithSquad: 0,
			}),
		]);
		const by = new Map(rows.map((r) => [r.competitionSeasonId, r.playable]));
		expect(by.get(1)).toBe(true);
		expect(by.get(2)).toBe(false);
		expect(by.get(3)).toBe(false);
		expect(by.get(4)).toBe(false);
	});

	it("orders playable first, then OPEN_LEAGUES order, unknown last by name", () => {
		const rows = leagueRows([
			agg({
				competitionSeasonId: 1,
				leagueApiId: 140,
				name: "La Liga",
				clubsWithSquad: 0,
			}),
			agg({
				competitionSeasonId: 2,
				leagueApiId: 999,
				name: "Zeta",
				clubsWithSquad: 0,
			}),
			agg({
				competitionSeasonId: 3,
				leagueApiId: 40,
				name: "Championship",
				clubsWithSquad: 0,
			}),
			agg({
				competitionSeasonId: 4,
				leagueApiId: 998,
				name: "Alpha",
				clubsWithSquad: 0,
			}),
			agg({ competitionSeasonId: 5, leagueApiId: 78, name: "Bundesliga" }),
		]);
		expect(rows.map((r) => r.competitionSeasonId)).toEqual([5, 3, 1, 4, 2]);
	});

	it("drops the helper fields from the output", () => {
		const [row] = leagueRows([agg({})]);
		expect(row).toEqual({
			competitionSeasonId: 1,
			name: "Premier League",
			country: "England",
			season: 2024,
			clubCount: 20,
			playable: true,
			realSquads: false,
		});
	});
});

describe("leagueRows — squad versions", () => {
	const generated = agg({ competitionSeasonId: 5, leagueApiId: 140 });
	const api = agg({
		competitionSeasonId: 11,
		leagueApiId: 140,
		squadSource: "api",
		ready: true,
	});

	it("offers the ready api version (real squads), one row per league", () => {
		const rows = leagueRows([generated, api]);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			competitionSeasonId: 11,
			realSquads: true,
		});
	});

	it("offers generated while the api version is not ready", () => {
		const rows = leagueRows([generated, { ...api, ready: false }]);
		expect(rows.map((r) => [r.competitionSeasonId, r.realSquads])).toEqual([
			[5, false],
		]);
	});

	it("offers generated when the ready api version is not playable", () => {
		const rows = leagueRows([generated, { ...api, clubsWithSquad: 17 }]);
		expect(rows.map((r) => r.competitionSeasonId)).toEqual([5]);
	});

	it("offers the Premier League's only (api) version", () => {
		const rows = leagueRows([
			agg({ competitionSeasonId: 2, squadSource: "api", ready: true }),
		]);
		expect(rows).toEqual([
			expect.objectContaining({ competitionSeasonId: 2, realSquads: true }),
		]);
	});

	it("does not offer a lone api version that is not ready", () => {
		expect(
			leagueRows([agg({ competitionSeasonId: 2, squadSource: "api" })]),
		).toEqual([]);
	});
});
