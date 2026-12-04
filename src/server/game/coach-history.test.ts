import { describe, expect, it } from "vitest";

import {
	clubCoaches,
	coachSpells,
	type MoveRow,
	type SpellRow,
	visibleCoachWindow,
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

describe("visibleCoachWindow", () => {
	const winter = [
		move({ seq: 1 }),
		move({
			seq: 2,
			kind: "hired",
			coachId: 2,
			coachName: "Bob",
			reason: null,
			source: "poached",
			fromClubId: 11,
			fromClubName: "Beta",
		}),
	];

	it("shows the latest window of the season in move order until a league step is played after it", () => {
		const v = visibleCoachWindow([...winter].reverse(), 1, 25);
		expect(v?.window).toBe("winter");
		expect(v?.moves.map((m) => m.kind)).toEqual(["sacked", "hired"]);
		expect(v?.moves[1]).toMatchObject({
			source: "poached",
			fromClubName: "Beta",
		});
		expect(visibleCoachWindow(winter, 1, 26)).toBeNull();
	});

	it("prefers winter over summer in one season and ignores other seasons", () => {
		const rows = [
			...winter,
			move({ window: "summer", position: 1, coachId: 9 }),
			move({ seasonNo: 2, window: "summer", position: 1, coachId: 8 }),
		];
		expect(visibleCoachWindow(rows, 1, 25)?.window).toBe("winter");
		const summer = visibleCoachWindow(rows, 2, 1);
		expect(summer?.window).toBe("summer");
		expect(summer?.moves.map((m) => m.coachId)).toEqual([8]);
		expect(visibleCoachWindow(rows, 2, 2)).toBeNull();
	});

	it("is null without moves", () => {
		expect(visibleCoachWindow([], 1, 1)).toBeNull();
	});
});
