import { describe, expect, it } from "vitest";

import {
	clubCoaches,
	coachSpells,
	groupCoachWindows,
	type MoveRow,
	type SpellRow,
} from "./coach-history";

const spell = (over: Partial<SpellRow>): SpellRow => ({
	coachId: 1,
	coachName: "Anna",
	clubId: 10,
	clubName: "Alpha",
	fromSeason: 1,
	fromPosition: 1,
	toSeason: null,
	toPosition: null,
	endReason: null,
	...over,
});

const move = (over: Partial<MoveRow>): MoveRow => ({
	seasonNo: 1,
	window: "winter",
	seq: 1,
	position: 25,
	coachId: 1,
	coachName: "Anna",
	clubId: 10,
	clubName: "Alpha",
	kind: "sacked",
	reason: "losses",
	source: null,
	fromClubId: null,
	fromClubName: null,
	clubCountry: "England",
	fromClubCountry: null,
	...over,
});

describe("coachSpells / clubCoaches", () => {
	it("a spell closed by the summer window ends with the previous season", () => {
		const rows = [
			spell({ toSeason: 2, toPosition: 1, endReason: "sacked" }),
			spell({ fromSeason: 2, fromPosition: 29, toSeason: 2, toPosition: 29 }),
		];
		expect(coachSpells(rows).map((r) => r.toSeason)).toEqual([1, 2]);
		expect(clubCoaches(rows).map((r) => r.toSeason)).toEqual([1, 2]);
	});

	it("the summer at position 0 as at 1 of an older career; a spell from 0 keeps its season", () => {
		const rows = [
			spell({
				fromPosition: 0,
				toSeason: 2,
				toPosition: 0,
				endReason: "sacked",
			}),
			spell({ fromSeason: 2, fromPosition: 0, toSeason: 3, toPosition: 1 }),
			spell({ fromSeason: 3, fromPosition: 1, toSeason: 3, toPosition: 33 }),
		];
		expect(coachSpells(rows).map((r) => [r.fromSeason, r.toSeason])).toEqual([
			[1, 1],
			[2, 2],
			[3, 3],
		]);
	});

	it("orders a coach's spells chronologically with the end reason, the open one last", () => {
		const rows = [
			spell({ clubId: 11, clubName: "Beta", fromSeason: 2, fromPosition: 1 }),
			spell({
				toSeason: 1,
				toPosition: 24,
				endReason: "sacked",
				fromPosition: 1,
			}),
			spell({
				clubId: 12,
				clubName: "Gamma",
				fromSeason: 1,
				fromPosition: 25,
				toSeason: 2,
				toPosition: 1,
				endReason: "poached",
			}),
		];
		expect(coachSpells(rows)).toEqual([
			{
				clubId: 10,
				name: "Alpha",
				fromSeason: 1,
				toSeason: 1,
				endReason: "sacked",
			},
			{
				clubId: 12,
				name: "Gamma",
				fromSeason: 1,
				toSeason: 1, // closed by the summer window of season 2
				endReason: "poached",
			},
			{
				clubId: 11,
				name: "Beta",
				fromSeason: 2,
				toSeason: null,
				endReason: null,
			},
		]);
	});

	it("lists the coaches of a club with two coaches in a season, oldest first", () => {
		const rows = [
			spell({ coachId: 2, coachName: "Bob", fromSeason: 1, fromPosition: 25 }),
			spell({
				toSeason: 1,
				toPosition: 24,
				endReason: "sacked",
			}),
		];
		const out = clubCoaches(rows);
		expect(out.map((c) => c.name)).toEqual(["Anna", "Bob"]);
		expect(out[0]).toMatchObject({ toSeason: 1, endReason: "sacked" });
		expect(out[1]).toMatchObject({ toSeason: null, endReason: null });
	});
});

describe("groupCoachWindows", () => {
	it("groups by season and window, newest first, winter before summer, moves in seq order", () => {
		const rows = [
			move({ seasonNo: 1, window: "summer", position: 1, seq: 1, coachId: 1 }),
			move({ seasonNo: 2, window: "summer", position: 1, seq: 2, coachId: 6 }),
			move({ seasonNo: 1, window: "winter", seq: 2, coachId: 3 }),
			move({ seasonNo: 2, window: "summer", position: 1, seq: 1, coachId: 5 }),
			move({ seasonNo: 1, window: "winter", seq: 1, coachId: 2 }),
			move({ seasonNo: 2, window: "winter", seq: 1, coachId: 4 }),
		];
		const out = groupCoachWindows(rows);
		expect(out.map((w) => `${w.seasonNo}${w.window}`)).toEqual([
			"2winter",
			"2summer",
			"1winter",
			"1summer",
		]);
		expect(out.map((w) => w.moves.map((m) => m.coachId))).toEqual([
			[4],
			[5, 6],
			[2, 3],
			[1],
		]);
	});

	it("keeps the move details", () => {
		const out = groupCoachWindows([
			move({
				kind: "hired",
				source: "poached",
				reason: null,
				fromClubId: 11,
				fromClubName: "Beta",
				fromClubCountry: "Spain",
			}),
		]);
		expect(out[0]?.moves[0]).toMatchObject({
			kind: "hired",
			source: "poached",
			fromClubName: "Beta",
			clubCountry: "England",
			fromClubCountry: "Spain",
		});
	});

	it("is empty without moves", () => {
		expect(groupCoachWindows([])).toEqual([]);
	});
});
