import { describe, expect, it } from "vitest";

import { allTimeTables, type LeagueSeasonRecord } from "./all-time";

const rec = (
	seasonNo: number,
	leagueApiId: number,
	name: string,
	[won, drawn, lost]: [number, number, number],
	[goalsFor, goalsAgainst]: [number, number],
): LeagueSeasonRecord => ({
	seasonNo,
	leagueApiId,
	clubId: name.charCodeAt(0),
	name,
	played: won + drawn + lost,
	won,
	drawn,
	lost,
	goalsFor,
	goalsAgainst,
});

describe("allTimeTables", () => {
	it("sums the seasons of a club per league, a move opens a row in the other league", () => {
		const tables = allTimeTables([
			rec(1, 42, "Alfa", [2, 1, 1], [6, 3]),
			rec(1, 42, "Bravo", [1, 1, 2], [3, 6]),
			rec(2, 42, "Bravo", [3, 0, 1], [7, 2]),
			rec(1, 41, "Charlie", [4, 0, 0], [9, 0]),
			rec(2, 41, "Alfa", [0, 1, 3], [1, 8]),
		]);
		expect(tables.map((t) => t.leagueApiId)).toEqual([41, 42]);
		expect(tables[1]?.rows).toEqual([
			{
				clubId: 66,
				name: "Bravo",
				seasons: 2,
				titles: 1,
				played: 8,
				won: 4,
				drawn: 1,
				lost: 3,
				goalsFor: 10,
				goalsAgainst: 8,
				goalDiff: 2,
				points: 13,
			},
			expect.objectContaining({
				name: "Alfa",
				seasons: 1,
				titles: 1,
				points: 7,
			}),
		]);
		expect(tables[0]?.rows.map((r) => [r.name, r.points, r.titles])).toEqual([
			["Charlie", 12, 1],
			["Alfa", 1, 1],
		]);
	});

	it("ranks and picks the champion as a league table: goal difference, goals, name", () => {
		const [table] = allTimeTables([
			rec(1, 39, "Delta", [1, 0, 0], [2, 1]),
			rec(1, 39, "Charlie", [1, 0, 0], [3, 2]),
			rec(1, 39, "Bravo", [1, 0, 0], [3, 2]),
			rec(1, 39, "Alfa", [1, 0, 0], [1, 1]),
		]);
		expect(table?.rows.map((r) => [r.name, r.titles])).toEqual([
			["Bravo", 1],
			["Charlie", 0],
			["Delta", 0],
			["Alfa", 0],
		]);
	});

	it("puts the English pool before Spain and is empty without a completed season", () => {
		const tables = allTimeTables([
			rec(1, 140, "Alfa", [1, 0, 0], [1, 0]),
			rec(1, 900001, "Bravo", [1, 0, 0], [1, 0]),
		]);
		expect(tables.map((t) => t.leagueApiId)).toEqual([900001, 140]);
		expect(allTimeTables([])).toEqual([]);
	});
});
