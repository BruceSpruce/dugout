import { describe, expect, it } from "vitest";
import { NATIONALITIES } from "~/i18n/nationality";
import { NAME_POOLS } from "~/import/synthetic/names";
import { coachNamePool, drawCoachName, hasOwnNamePool } from "./coach-names";

describe("coachNamePool", () => {
	it("gives every known nationality a pool of the minimum size", () => {
		for (const n of NATIONALITIES) {
			const p = coachNamePool(n);
			expect(p.first.length, n).toBeGreaterThanOrEqual(25);
			expect(p.last.length, n).toBeGreaterThanOrEqual(40);
		}
	});

	it("maps Poland to the Polish pool and league countries to themselves", () => {
		expect(coachNamePool("Poland").last).toContain("Kowalski");
		expect(coachNamePool("Spain")).toBe(NAME_POOLS.Spain);
		expect(coachNamePool("Brazil")).toBe(NAME_POOLS.Portugal);
		expect(coachNamePool("Austria")).toBe(NAME_POOLS.Germany);
	});

	it("falls back to England for an unknown string", () => {
		expect(coachNamePool("Atlantis")).toBe(NAME_POOLS.England);
		expect(coachNamePool("toString")).toBe(NAME_POOLS.England);
	});
});

describe("drawCoachName", () => {
	it("keeps the given parts (trimmed) and draws the rest", () => {
		const rng = () => 0;
		expect(
			drawCoachName(rng, "Poland", { firstName: " Adam ", lastName: "" }),
		).toEqual({ firstName: "Adam", lastName: coachNamePool("Poland").last[0] });
		expect(
			drawCoachName(rng, "Poland", { firstName: "A", lastName: "B" }),
		).toEqual({ firstName: "A", lastName: "B" });
	});

	it("is fixed for a fixed rng sequence", () => {
		const seq = [0, 0.999999];
		let i = 0;
		const rng = () => seq[i++ % seq.length] ?? 0;
		const p = coachNamePool("Poland");
		expect(drawCoachName(rng, "Poland")).toEqual({
			firstName: p.first[0],
			lastName: p.last[p.last.length - 1],
		});
	});
});

describe("hasOwnNamePool", () => {
	it("is true for Poland and England, false for a nationality that falls back to England", () => {
		expect(hasOwnNamePool("Poland")).toBe(true);
		expect(hasOwnNamePool("England")).toBe(true);
		expect(hasOwnNamePool("Finland")).toBe(false);
	});
});
