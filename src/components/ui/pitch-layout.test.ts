import { describe, expect, it } from "vitest";
import { FORMATIONS, type FormationId } from "~/engine/tactics";
import { pitchName, pitchRows } from "./pitch-layout";

describe("pitchRows", () => {
	for (const id of Object.keys(FORMATIONS) as FormationId[]) {
		it(`${id}: każdy slot 0..10 raz, ST na górze, GK na dole`, () => {
			const rows = pitchRows(id);
			const all = rows.flatMap((r) => r.indices).sort((a, b) => a - b);
			expect(all).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
			expect(rows[0]?.role).toBe("ST");
			expect(rows[rows.length - 1]?.role).toBe("GK");
		});
	}

	it("4-2-3-1 → ST | AM×3 | DM×2 | DEF×4 | GK", () => {
		const rows = pitchRows("4-2-3-1" as FormationId);
		expect(rows.map((r) => [r.role, r.indices.length])).toEqual([
			["ST", 1],
			["AM", 3],
			["DM", 2],
			["DEF", 4],
			["GK", 1],
		]);
	});
});

describe("pitchName", () => {
	it("zostawia jedno słowo", () => {
		expect(pitchName("Rodri")).toBe("Rodri");
	});
	it("odrzuca imię", () => {
		expect(pitchName("Bukayo Saka")).toBe("Saka");
		expect(pitchName("Kevin De Bruyne")).toBe("De Bruyne");
	});
	it("przycina spacje, pusty → pusty", () => {
		expect(pitchName("  Bukayo   Saka ")).toBe("Saka");
		expect(pitchName("   ")).toBe("");
		expect(pitchName("")).toBe("");
	});
});
