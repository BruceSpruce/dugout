import { describe, expect, it } from "vitest";

import { trainedColumns } from "./trained-columns";

const g = (
	attribute: Parameters<typeof trainedColumns>[1][number]["attribute"],
) => ({ attribute, tenths: 36 });

describe("trainedColumns", () => {
	it("finishing feeds attack and the overall of an Attacker", () => {
		const c = trainedColumns("Attacker", [g("finishing")]);
		expect(Object.keys(c).sort()).toEqual(["attack", "overall"]);
	});

	it("heading feeds attack and defense", () => {
		const c = trainedColumns("Midfielder", [g("heading")]);
		expect(c.attack).toBeDefined();
		expect(c.defense).toBeDefined();
		expect(c.creativity).toBeUndefined();
	});

	it("penalties and stamina feed no column", () => {
		expect(trainedColumns("Attacker", [g("penalties"), g("stamina")])).toEqual(
			{},
		);
	});

	it("tackling of a Goalkeeper feeds defense but not the overall", () => {
		const c = trainedColumns("Goalkeeper", [g("tackling")]);
		expect(c.defense).toBeDefined();
		expect(c.overall).toBeUndefined();
	});

	it("discipline feeds discipline, and the overall of a Defender only", () => {
		expect(trainedColumns("Defender", [g("discipline")]).overall).toBeDefined();
		const a = trainedColumns("Attacker", [g("discipline")]);
		expect(a.discipline).toBeDefined();
		expect(a.overall).toBeUndefined();
	});
});
