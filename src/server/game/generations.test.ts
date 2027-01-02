import { describe, expect, it } from "vitest";

import {
	ATTRIBUTE_IDS,
	aggregateAttributes,
	type PlayerAttributes,
} from "~/engine/attributes";
import {
	academyIntake,
	GENERATIONS,
	withPoolRegulars,
} from "~/engine/generations";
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

describe("withPoolRegulars", () => {
	/** 3 GK, 8 DF, 8 MF, 6 FW: the first of each position are the strongest. */
	const squad = (clubId: number): PlayerAttributes[] =>
		(
			[
				["Goalkeeper", 3],
				["Defender", 8],
				["Midfielder", 8],
				["Attacker", 6],
			] as const
		).flatMap(([position, n], p) =>
			Array.from({ length: n }, (_, i) => ({
				playerId: clubId * 100 + p * 10 + i,
				name: "",
				clubId,
				position,
				minutes: 0,
				...aggregateAttributes(first.values, position),
				overall: 80 - i,
				values: first.values,
				heightCm: null,
			})),
		);
	const squads = new Map([
		[1, squad(1)],
		[2, squad(2)],
	]);

	it("makes the best eleven of a pool club regulars and leaves the league clubs alone", () => {
		const apps = withPoolRegulars(new Map([[100, 31]]), squads, [2]);
		const regulars = [...apps].filter(([id]) => id !== 100);
		expect(apps.get(100)).toBe(31);
		expect(regulars).toHaveLength(11);
		expect(regulars.every(([, n]) => n === 20)).toBe(true);
		expect(regulars.map(([id]) => id)).toEqual(
			expect.arrayContaining([200, 210, 220, 230]),
		);
		expect(regulars.every(([id]) => id >= 200 && id < 300)).toBe(true);
	});

	it("changes nothing in a career without the pool", () => {
		const apps = new Map([[100, 31]]);
		expect(withPoolRegulars(apps, squads, [])).toEqual(apps);
	});
});

describe("academyPlayerRow", () => {
	it("belongs to the game, with a unique key and a name that follows from it", () => {
		const row = academyPlayerRow(9, 2, { ...first, clubId: 16 }, "England");
		expect(row).toMatchObject({
			gameId: 9,
			sourceKey: `academy:9:2:16:${first.no}`,
			birthDate: first.birthDate,
			heightCm: first.heightCm,
		});
		expect(row.name).toBe(`${row.firstName?.charAt(0)}. ${row.lastName}`);
		expect(academyPlayerRow(9, 2, { ...first, clubId: 16 }, "England")).toEqual(
			row,
		);
		const keys = [
			academyPlayerRow(9, 2, { ...second, clubId: 16 }, "England"),
			academyPlayerRow(9, 2, { ...first, clubId: 17 }, "England"),
			academyPlayerRow(9, 3, { ...first, clubId: 16 }, "England"),
			academyPlayerRow(8, 2, { ...first, clubId: 16 }, "England"),
		].map((r) => r.sourceKey);
		expect(new Set([row.sourceKey, ...keys]).size).toBe(5);
	});

	it("comes mostly from the country of his club", () => {
		for (const country of ["England", "Spain"] as const) {
			const people = Array.from({ length: 200 }, (_, clubId) =>
				academyPlayerRow(9, 2, { ...first, clubId }, country),
			);
			const home = people.filter((p) => p.nationality === country).length;
			expect(home / people.length).toBeGreaterThan(0.6);
			expect(home).toBeLessThan(people.length);
		}
	});

	it("keeps the people of the English academies", () => {
		// Written down from the code before the countries.
		expect(
			academyPlayerRow(9, 2, { ...first, no: 1, clubId: 16 }, "England"),
		).toMatchObject({ name: "N. Lewis", nationality: "England" });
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
