import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CAREER_LEAGUES } from "../../engine/career-leagues";
import { OPEN_LEAGUES, OPEN_SEASON } from "../openfootball/leagues";
import { normalizeOpenSeason, type RawSeason } from "../openfootball/normalize";
import { SPANISH_GROUPS } from "./spain";
import {
	SPANISH_CLUBS,
	SPANISH_GROUP_CENTRES,
	seniorClubKeyOf,
	spanishClubLocation,
} from "./spain-clubs";

/** The clubs of the career leagues as the loaders create them. */
const clubs: { key: string; name: string; tier: number }[] = [
	...OPEN_LEAGUES.filter((l) => l.country === "Spain").flatMap((l) =>
		normalizeOpenSeason(
			JSON.parse(
				readFileSync(
					join(process.cwd(), "data/openfootball/2024-25", `${l.code}.json`),
					"utf8",
				),
			) as RawSeason,
			l,
			OPEN_SEASON,
		).clubs.map((c) => ({
			key: c.sourceKey,
			name: c.name,
			tier: l.leagueApiId === 140 ? 1 : 2,
		})),
	),
	...SPANISH_GROUPS.flatMap((g) =>
		(g.clubNames ?? []).map((name, i) => ({
			key: `${g.key}:${i + 1}`,
			name,
			tier: g.tier,
		})),
	),
];
const byKey = new Map(clubs.map((c) => [c.key, c]));

/** Every reserve team of the 172 clubs with its senior team, by name. */
const RESERVES: Record<string, string> = {
	"Osasuna Promesas": "CA Osasuna",
	"Real Sociedad B": "Real Sociedad de Fútbol",
	"Bilbao Athletic": "Athletic Club",
	"RC Celta Fortuna": "RC Celta de Vigo",
	"FC Barcelona Atlètic": "FC Barcelona",
	"Real Betis B": "Real Betis Balompié",
	"Sevilla Atlético": "Sevilla FC",
	"Villarreal CF B": "Villarreal CF",
	"Real Madrid Castilla": "Real Madrid CF",
	"Atlético Madrid B": "Club Atlético de Madrid",
	"Deportivo Fabril": "Deportivo La Coruña",
	"Rayo Cantabria": "Racing Santander",
	"Real Valladolid B": "Real Valladolid CF",
	"Deportivo Aragón": "Real Zaragoza",
	"Real Sociedad C": "Real Sociedad B",
	"Deportivo Alavés B": "Deportivo Alavés",
	"SD Eibar B": "SD Eibar",
	"RCD Espanyol B": "RCD Espanyol de Barcelona",
	"RCD Mallorca B": "RCD Mallorca",
	"Valencia Mestalla": "Valencia CF",
	"Elche Ilicitano": "Elche CF",
	"Recreativo Granada": "Granada CF",
	"Cádiz CF B": "Cádiz CF",
	"UD Almería B": "UD Almería",
	"CD Tenerife B": "CD Tenerife",
	"Getafe CF B": "Getafe CF",
	"Real Madrid C": "Real Madrid Castilla",
};

describe("SPANISH_CLUBS", () => {
	it("lists exactly the 172 league clubs", () => {
		expect(clubs).toHaveLength(172);
		expect(Object.keys(SPANISH_CLUBS).sort()).toEqual(
			clubs.map((c) => c.key).sort(),
		);
	});

	it("names in its comments the club of each key", () => {
		const source = readFileSync(
			join(process.cwd(), "src/import/world/spain-clubs.ts"),
			"utf8",
		);
		const commented = [
			...source.matchAll(/^\t"([^"]+)": \[[^\]]*\], \/\/ (.+)$/gm),
		].map((m) => [m[1], m[2]]);
		expect(commented).toHaveLength(172);
		for (const [key, name] of commented)
			expect(name, key).toBe(byKey.get(key as string)?.name);
	});

	it("places every club in Spain, the Balearics, Andorra, Ceuta or Melilla", () => {
		for (const { key, name } of clubs) {
			const at = spanishClubLocation(key);
			expect(at, name).toBeDefined();
			if (!at) continue;
			expect(at.lat, name).toBeGreaterThan(35.2);
			expect(at.lat, name).toBeLessThan(43.8);
			expect(at.lon, name).toBeGreaterThan(-9.3);
			expect(at.lon, name).toBeLessThan(4.4);
		}
	});

	it("puts the clubs of the Canary Islands in Madrid", () => {
		for (const name of [
			"UD Las Palmas",
			"CD Tenerife",
			"CD Tenerife B",
			"Unión Sur Yaiza",
			"CD Atlético Paso",
		]) {
			const key = clubs.find((c) => c.name === name)?.key ?? "";
			expect(spanishClubLocation(key), name).toEqual(
				spanishClubLocation("of:real-madrid-cf"),
			);
		}
	});
});

describe("seniorClubKeyOf", () => {
	it("knows every reserve team and no other club", () => {
		const found = clubs.flatMap(({ key, name }) => {
			const senior = seniorClubKeyOf(key);
			return senior === undefined ? [] : [[name, byKey.get(senior)?.name]];
		});
		expect(Object.fromEntries(found)).toEqual(RESERVES);
	});

	it("names a team on a higher tier, in the same town", () => {
		for (const { key, name, tier } of clubs) {
			const senior = seniorClubKeyOf(key);
			if (senior === undefined) continue;
			expect(byKey.get(senior)?.tier, name).toBeLessThan(tier);
			expect(spanishClubLocation(senior), name).toEqual(
				spanishClubLocation(key),
			);
		}
	});

	it("goes one team up at a time", () => {
		expect(seniorClubKeyOf("es:879:16")).toBe("es:436:16");
		expect(seniorClubKeyOf("es:436:16")).toBe("of:real-madrid-cf");
		expect(seniorClubKeyOf("of:real-madrid-cf")).toBeUndefined();
		expect(seniorClubKeyOf("pool:ES-A:1")).toBeUndefined();
	});
});

describe("the group centres", () => {
	it("exist for the leagues of tiers 3 to 5 only", () => {
		expect(Object.keys(SPANISH_GROUP_CENTRES).map(Number)).toEqual(
			CAREER_LEAGUES.filter((l) => l.country === "Spain" && l.tier >= 3).map(
				(l) => l.leagueApiId,
			),
		);
	});

	it("give the pool clubs the region of the tier 4 group of their letter", () => {
		["A", "B", "C", "D", "E"].forEach((letter, i) => {
			const centre = SPANISH_GROUP_CENTRES[875 + i];
			expect(centre).toBeDefined();
			expect(spanishClubLocation(`pool:ES-${letter}:7`)).toEqual(centre);
			expect(SPANISH_GROUP_CENTRES[900011 + i]).toEqual(centre);
		});
	});

	it("leave clubs outside Spain without a location", () => {
		for (const key of ["pool:A:1", "pool:ES-F:1", "of:arsenal-fc", "toString"])
			expect(spanishClubLocation(key), key).toBeUndefined();
	});
});
