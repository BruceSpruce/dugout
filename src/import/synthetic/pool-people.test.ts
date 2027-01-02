import { describe, expect, it } from "vitest";

import { isKnownNationality } from "../../i18n/nationality";
import { EUROPE_POOL_CLUBS } from "../world/europe-pool";
import { coachNamePool } from "./coach-names";
import { generatePerson } from "./generate";
import { NAME_POOLS } from "./names";
import { POOL_FOREIGNERS, peopleNamePool } from "./pool-people";

/** Countries that share the English names on purpose. */
const BRITISH_ISLES = [
	"England",
	"Scotland",
	"Wales",
	"Northern Ireland",
	"Republic of Ireland",
];

describe("peopleNamePool", () => {
	it("has names for every country of the pool, English ones only for the British Isles", () => {
		const countries = new Set([
			...EUROPE_POOL_CLUBS.map((c) => c.country),
			...POOL_FOREIGNERS,
		]);
		const english = [...countries].filter(
			(c) => peopleNamePool(c) === NAME_POOLS.England,
		);
		expect(english.sort()).toEqual([...BRITISH_ISLES].sort());
		for (const c of countries) {
			const { first, last } = peopleNamePool(c);
			expect(new Set(first).size, c).toBe(first.length);
			expect(new Set(last).size, c).toBe(last.length);
			expect(first.length * last.length, c).toBeGreaterThan(400);
			expect([...first, ...last].every((n) => n !== "")).toBe(true);
		}
	});

	it("uses the names of the coach form where it has them", () => {
		expect(peopleNamePool("Poland")).toBe(coachNamePool("Poland"));
	});
});

describe("generatePerson in a club of the European pool", () => {
	it("is mostly of the club's country, otherwise from POOL_FOREIGNERS", () => {
		const people = Array.from({ length: 400 }, (_, i) =>
			generatePerson(`academy:1:2:3:${i}`, "Azerbaijan"),
		);
		const home = people.filter((p) => p.nationality === "Azerbaijan").length;
		expect(home / 400).toBeGreaterThan(0.6);
		expect(home / 400).toBeLessThan(0.8);
		for (const p of people) {
			expect(["Azerbaijan", ...POOL_FOREIGNERS]).toContain(p.nationality);
			expect(peopleNamePool(p.nationality).last).toContain(p.lastName);
		}
	});

	it("lists foreigners of known nationalities, each once", () => {
		expect(new Set(POOL_FOREIGNERS).size).toBe(POOL_FOREIGNERS.length);
		for (const c of POOL_FOREIGNERS)
			expect(isKnownNationality(c), c).toBe(true);
	});
});
