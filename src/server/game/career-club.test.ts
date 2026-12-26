import { describe, expect, it } from "vitest";
import {
	type CareerLeagueRow,
	humanClubBySeason,
	lastSpellClubId,
	viewedLeague,
} from "./career-club";

describe("lastSpellClubId", () => {
	it("otwarty spell wygrywa, inaczej ostatni zakonczony", () => {
		expect(lastSpellClubId([])).toBeNull();
		expect(
			lastSpellClubId([
				{
					clubId: 1,
					fromSeason: 1,
					fromPosition: 1,
					toSeason: 2,
					toPosition: 20,
				},
				{
					clubId: 2,
					fromSeason: 2,
					fromPosition: 21,
					toSeason: null,
					toPosition: null,
				},
			]),
		).toBe(2);
		expect(
			lastSpellClubId([
				{
					clubId: 1,
					fromSeason: 1,
					fromPosition: 1,
					toSeason: 2,
					toPosition: 27,
				},
				{
					clubId: 3,
					fromSeason: 2,
					fromPosition: 1,
					toSeason: 3,
					toPosition: 1,
				},
				{
					clubId: 2,
					fromSeason: 2,
					fromPosition: 28,
					toSeason: 2,
					toPosition: 40,
				},
			]),
		).toBe(3);
		// Same end: the later start (a spell that began and ended in the same window position).
		expect(
			lastSpellClubId([
				{
					clubId: 1,
					fromSeason: 1,
					fromPosition: 1,
					toSeason: 2,
					toPosition: 27,
				},
				{
					clubId: 4,
					fromSeason: 2,
					fromPosition: 27,
					toSeason: 2,
					toPosition: 27,
				},
			]),
		).toBe(4);
	});
});

describe("viewedLeague", () => {
	const row = (
		stage: CareerLeagueRow["stage"],
		tier: number,
		competitionSeasonId: number,
		hasClub = false,
		country: CareerLeagueRow["country"] = "England",
	): CareerLeagueRow => ({
		stage,
		tier,
		competitionSeasonId,
		country,
		hasClub,
	});

	it("liga klubu, nie baraze ani puchar", () => {
		const rows = [
			row("league", 1, 10),
			row("cup", 1, 48, true),
			row("playoff", 3, 30, true),
			row("league", 3, 31, true),
		];
		expect(viewedLeague(rows, true)?.competitionSeasonId).toBe(31);
		expect(viewedLeague(rows, false)?.competitionSeasonId).toBe(31);
	});

	it("zatrudniony bez ligi: brak; bezrobotny bez ligi ostatniego klubu: najwyzsza liga", () => {
		const rows = [
			row("cup", 1, 48),
			row("league", 2, 20),
			row("league", 1, 11),
		];
		expect(viewedLeague(rows, true)).toBeUndefined();
		expect(viewedLeague(rows, false)?.competitionSeasonId).toBe(11);
		expect(viewedLeague([row("cup", 1, 48)], false)).toBeUndefined();
	});

	it("bezrobotny bez historii: liga kraju startu, chocby inna miala nizsze id", () => {
		const rows = [
			row("league", 1, 5, false, "Spain"),
			row("league", 2, 20),
			row("league", 1, 11),
		];
		expect(viewedLeague(rows, false)?.competitionSeasonId).toBe(11);
		// The league of his last club wins, whatever its country.
		const spain = [...rows, row("league", 2, 6, true, "Spain")];
		expect(viewedLeague(spain, false)?.competitionSeasonId).toBe(6);
	});
});

describe("humanClubBySeason", () => {
	it("trzymany wiersz, inaczej ostatnio opuszczony, inaczej obecny klub", () => {
		const clubs = humanClubBySeason(
			[
				{ seasonNo: 1, clubId: 5, leftPosition: null },
				// Season 2: left club 5 in the winter, then took club 7 and held it.
				{ seasonNo: 2, clubId: 5, leftPosition: 28 },
				{ seasonNo: 2, clubId: 7, leftPosition: null },
				// Season 3: sacked twice (left 7, then 9 later): the last one he left.
				{ seasonNo: 3, clubId: 7, leftPosition: 10 },
				{ seasonNo: 3, clubId: 9, leftPosition: 28 },
			],
			[1, 2, 3, 4],
			null,
		);
		expect([...clubs]).toEqual([
			[1, 5],
			[2, 7],
			[3, 9],
		]);
	});

	it("sezon bez wierszy (kariera sprzed celow): obecny klub", () => {
		expect([...humanClubBySeason([], [1, 2], 3)]).toEqual([
			[1, 3],
			[2, 3],
		]);
	});
});
