import { describe, expect, it } from "vitest";

import { zoneOf, zonesFor } from "./league-zones";

describe("zoneOf", () => {
	it("follows the 2024/25 zone boundaries of the 8 leagues", () => {
		const cases: [league: number, size: number, expected: string][] = [
			// 1..size as one letter per position: c=ucl e=uel k=uecl p=promotion o=promotionPlayoff
			// r=relegationPlayoff x=relegation .=none
			[39, 20, "ccccc ek... ..... ..xxx"],
			[40, 24, "ppooo o.... ..... ..... .xxx"],
			[41, 24, "ppooo o.... ..... ..... xxxx"],
			[42, 24, "pppoo oo... ..... ..... ..xx"],
			[900001, 24, "p.... ..... ..... ..... ...."],
			[900002, 24, "p.... ..... ..... ..... ...."],
			[140, 20, "ccccc eek.. ..... ..xxx"],
			[78, 18, "cccce k.... ..... rxx"],
			[135, 20, "cccce k.... ..... ..xxx"],
			[61, 18, "cccce k.... ..... rxx"],
			[88, 18, "ccek. ..... ..... rxx"],
			[94, 18, "ccek. ..... ..... rxx"],
		];
		const letter = {
			ucl: "c",
			uel: "e",
			uecl: "k",
			promotion: "p",
			promotionPlayoff: "o",
			relegationPlayoff: "r",
			relegation: "x",
		} as const;
		for (const [league, size, expected] of cases) {
			const got = zonesFor(league, size)
				.map((z) => (z ? letter[z] : "."))
				.join("");
			expect(got, `league ${league}`).toBe(expected.replaceAll(" ", ""));
		}
	});

	it("returns null for an unknown league and positions outside zones", () => {
		expect(zoneOf(999, 1)).toBeNull();
		expect(zoneOf(39, 10)).toBeNull();
		expect(zoneOf(39, 21)).toBeNull();
	});
});
