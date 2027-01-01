import { describe, expect, it } from "vitest";

import { CAREER_LEAGUES } from "~/engine/career-leagues";
import {
	CAREER_LEAGUE_SIZES,
	CAREER_RULES,
	type CareerLeagueId,
} from "~/engine/season-transition";

import { type ZoneKind, zoneOf, zonesFor } from "./league-zones";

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
			[141, 22, "ppooo o.... ..... ...xx xx"],
			[435, 20, "poooo ..... ..... xxxxx"],
			[875, 18, "poooo ..... ..rxx xxx"],
			[900011, 18, "ppppp ..... ..... ..."],
			[78, 18, "cccce k.... ..... ..."],
			[135, 20, "cccce k.... ..... ....."],
			[61, 18, "cccce k.... ..... ..."],
			[88, 18, "ccek. ..... ..... ..."],
			[94, 18, "ccek. ..... ..... ..."],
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

describe("zones of the career world", () => {
	const ids = Object.keys(CAREER_RULES).map(Number) as CareerLeagueId[];

	it("has rules for exactly the leagues of the world", () => {
		const world = CAREER_LEAGUES.map((l) => l.leagueApiId).sort(
			(a, b) => a - b,
		);
		expect(ids).toEqual(world);
		expect(Object.keys(CAREER_LEAGUE_SIZES).map(Number)).toEqual(world);
	});

	it.each(ids)("league %i: zones equal CAREER_RULES", (id) => {
		const size = CAREER_LEAGUE_SIZES[id];
		const { promoted, playoff, relegated, playout } = CAREER_RULES[id];
		const zones = zonesFor(id, size);
		const places = (kind: ZoneKind) =>
			zones.flatMap((z, i) => (z === kind ? [i + 1] : []));
		const range = (from: number, to: number) =>
			Array.from({ length: to - from + 1 }, (_, i) => from + i);

		expect(places("promotion")).toEqual(range(1, promoted));
		expect(places("promotionPlayoff")).toEqual(
			playoff ? range(...playoff) : [],
		);
		expect(places("relegationPlayoff")).toEqual(
			playout ? range(...playout) : [],
		);
		expect(places("relegation")).toEqual(range(size - relegated + 1, size));
	});
});
