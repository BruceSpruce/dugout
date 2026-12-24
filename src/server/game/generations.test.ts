import { describe, expect, it } from "vitest";

import { ATTRIBUTE_IDS } from "~/engine/attributes";
import { academyIntake, GENERATIONS } from "~/engine/generations";
import {
	academyPlayerRow,
	generationsMessage,
	prospectStars,
	startTenths,
	withPotentialStars,
} from "./generations";
import { parseParams } from "./inbox-model";

const [first, second] = academyIntake({
	tier: 4,
	squad: [],
	seasonYear: 2025,
	seed: 7,
});
if (!first || !second) throw new Error("no intake");

describe("academyPlayerRow", () => {
	it("belongs to the game, with a unique key and a name that follows from it", () => {
		const row = academyPlayerRow(9, 2, { ...first, clubId: 16 });
		expect(row).toMatchObject({
			gameId: 9,
			sourceKey: `academy:9:2:16:${first.no}`,
			birthDate: first.birthDate,
			heightCm: first.heightCm,
		});
		expect(row.name).toBe(`${row.firstName?.charAt(0)}. ${row.lastName}`);
		expect(academyPlayerRow(9, 2, { ...first, clubId: 16 })).toEqual(row);
		const keys = [
			academyPlayerRow(9, 2, { ...second, clubId: 16 }),
			academyPlayerRow(9, 2, { ...first, clubId: 17 }),
			academyPlayerRow(9, 3, { ...first, clubId: 16 }),
			academyPlayerRow(8, 2, { ...first, clubId: 16 }),
		].map((r) => r.sourceKey);
		expect(new Set([row.sourceKey, ...keys]).size).toBe(5);
	});
});

describe("startTenths", () => {
	it("keeps the 18 attributes and class exactly", () => {
		const tenths = startTenths(first.values);
		expect(Object.keys(tenths)).toHaveLength(ATTRIBUTE_IDS.length + 1);
		for (const id of [...ATTRIBUTE_IDS, "class"] as const) {
			expect(Number.isInteger(tenths[id])).toBe(true);
			expect(tenths[id] / 10).toBe(first.values[id]);
		}
	});
});

describe("generationsMessage", () => {
	const joined = [
		{ playerId: 1, clubId: 5 },
		{ playerId: 2, clubId: 6 },
		{ playerId: 3, clubId: 5 },
	];
	const retired = [{ playerId: 4, clubId: 6 }];

	it("names the players of the user's club and counts the world", () => {
		const m = generationsMessage(5, joined, retired);
		expect(m.params).toEqual({
			clubId: 5,
			joined: [1, 3],
			retired: [],
			worldJoined: 3,
			worldRetired: 1,
		});
		expect(parseParams(m.kind, m.params)).toEqual(m.params);
	});

	it("names nobody while he is unemployed", () => {
		const m = generationsMessage(null, joined, retired);
		expect(m.params).toEqual({
			clubId: null,
			joined: [],
			retired: [],
			worldJoined: 3,
			worldRetired: 1,
		});
		expect(parseParams(m.kind, m.params)).toEqual(m.params);
	});
});

describe("prospectStars / withPotentialStars", () => {
	it("shows stars up to the last prospect age, only with a known potential", () => {
		const p = { potential: 80, overall: 40 };
		expect(prospectStars(p, GENERATIONS.prospectMaxAge)).toBe(5);
		expect(prospectStars(p, GENERATIONS.prospectMaxAge + 1)).toBeNull();
		expect(prospectStars(p, null)).toBeNull();
		expect(prospectStars({ potential: null, overall: 40 }, 18)).toBeNull();
		expect(prospectStars({ overall: 40 }, 18)).toBeNull();
		// The overall can pass the potential.
		expect(prospectStars({ potential: 20, overall: 61 }, 18)).toBe(4);
	});

	it("replaces the raw potential by the stars", () => {
		const out = withPotentialStars(
			[
				{ playerId: 1, overall: 40, potential: 50.5, name: "A" },
				{ playerId: 2, overall: 40, potential: 40, name: "B" },
			],
			new Map([
				[1, "2007-01-01"],
				[2, "1990-01-01"],
			]),
			2,
		);
		expect(out).toEqual([
			{ playerId: 1, overall: 40, name: "A", potentialStars: 3 },
			{ playerId: 2, overall: 40, name: "B", potentialStars: null },
		]);
		expect(JSON.stringify(out)).not.toContain('"potential"');
	});
});
