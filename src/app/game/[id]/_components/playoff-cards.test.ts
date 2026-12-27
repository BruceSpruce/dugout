import { describe, expect, it } from "vitest";

import { playoffCards } from "./playoff-cards";

const of = (
	leagueApiId: number,
	squadSource: "game_playoff" | "game_playout" = "game_playoff",
) => ({ leagueApiId, squadSource });

describe("playoffCards", () => {
	it("England: one card per league", () => {
		expect(
			playoffCards([of(40), of(41), of(42)]).map((c) => [c.kind, c.key]),
		).toEqual([
			["league", "40"],
			["league", "41"],
			["league", "42"],
		]);
	});

	it("Spain: a league, two paths, one list for the five groups and the play-out last", () => {
		const cards = playoffCards([
			of(141),
			of(435),
			of(436),
			of(875),
			of(875, "game_playout"),
			of(876),
			of(877),
			of(878),
			of(879),
		]);
		expect(cards.map((c) => [c.kind, c.items.length])).toEqual([
			["league", 1],
			["path", 1],
			["path", 1],
			["list", 5],
			["playout", 1],
		]);
		expect(cards.flatMap((c) => (c.kind === "path" ? [c.path] : []))).toEqual([
			"A",
			"B",
		]);
		expect(new Set(cards.map((c) => c.key)).size).toBe(cards.length);
	});
});
