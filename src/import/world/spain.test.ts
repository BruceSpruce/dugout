import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CAREER_LEAGUES, careerLeagueOf } from "../../engine/career-leagues";
import {
	CAREER_LEAGUE_SIZES,
	type CareerLeagueId,
} from "../../engine/season-transition";
import { OPEN_LEAGUES, OPEN_SEASON } from "../openfootball/leagues";
import {
	normalizeOpenSeason,
	type RawSeason,
	slugKey,
} from "../openfootball/normalize";
import { POOL_CLUB_NAMES } from "../synthetic/names";
import { GENERATED_GROUPS } from "./groups";
import { SPANISH_GROUPS } from "./spain";

const named = SPANISH_GROUPS.flatMap((g) => g.clubNames ?? []);
/** Clubs of La Liga and Segunda from the openfootball files. */
const openClubs = OPEN_LEAGUES.filter((l) => l.country === "Spain").flatMap(
	(l) =>
		normalizeOpenSeason(
			JSON.parse(
				readFileSync(
					join(process.cwd(), "data/openfootball/2024-25", `${l.code}.json`),
					"utf8",
				),
			) as RawSeason,
			l,
			OPEN_SEASON,
		).clubs.map((c) => c.name),
);

describe("the generated leagues of Spain", () => {
	it("are tiers 3 and 4 with real names and a pool of 5 groups", () => {
		expect(
			SPANISH_GROUPS.map((g) => [g.key, g.leagueApiId, g.tier, g.size]),
		).toEqual([
			["es:435", 435, 3, 20],
			["es:436", 436, 3, 20],
			["es:875", 875, 4, 18],
			["es:876", 876, 4, 18],
			["es:877", 877, 4, 18],
			["es:878", 878, 4, 18],
			["es:879", 879, 4, 18],
			["pool:ES-A", 900011, 5, 18],
			["pool:ES-B", 900012, 5, 18],
			["pool:ES-C", 900013, 5, 18],
			["pool:ES-D", 900014, 5, 18],
			["pool:ES-E", 900015, 5, 18],
		]);
		expect(SPANISH_GROUPS.every((g) => g.country === "Spain")).toBe(true);
		for (const g of SPANISH_GROUPS)
			expect(g.clubNames?.length, g.key).toBe(
				g.tier === 5 ? undefined : g.size,
			);
	});

	it("spread the strength of the clubs in tier 4 at least as wide as in tier 3", () => {
		const spreads = (tier: number) =>
			SPANISH_GROUPS.filter((g) => g.tier === tier).map(
				(g) => g.strengthSpread ?? 1,
			);
		expect(Math.min(...spreads(3))).toBeGreaterThan(0);
		expect(Math.max(...spreads(3))).toBeLessThanOrEqual(
			Math.min(...spreads(4)),
		);
	});

	it("have the countries, tiers and sizes of the career registry", () => {
		for (const g of GENERATED_GROUPS) {
			const { country, tier } = careerLeagueOf(g.leagueApiId);
			expect([g.country, g.tier], g.key).toEqual([country, tier]);
			expect(g.size, g.key).toBe(
				CAREER_LEAGUE_SIZES[g.leagueApiId as CareerLeagueId],
			);
		}
	});

	it("complete the Spanish leagues of the registry with La Liga and Segunda", () => {
		const open = OPEN_LEAGUES.filter((l) => l.country === "Spain");
		expect(
			CAREER_LEAGUES.filter((l) => l.country === "Spain").map(
				(l) => l.leagueApiId,
			),
		).toEqual([...open, ...SPANISH_GROUPS].map((l) => l.leagueApiId));
	});

	it("name 130 clubs, all different from each other and from es.1 and es.2", () => {
		expect(named).toHaveLength(130);
		expect(openClubs).toHaveLength(42);
		const all = [...named, ...openClubs].map(slugKey);
		expect(new Set(all).size).toBe(172);
		for (const name of named) expect(name).toBe(name.trim());
	});

	it("keep the numbers of the clubs: they are the keys in every database", () => {
		// Recorded with the first version of the list. Reordering or renaming would put stored clubs
		// under other names than their squads and coaches.
		expect(
			createHash("sha256").update(JSON.stringify(named)).digest("hex"),
		).toBe("8b2e64a1a18ff53fd6c42bd2e5959ca82306000e995aae2650d75cb4bd6ae28a");
	});

	it("invent pool names only from towns without a club in the leagues above", () => {
		const words =
			` ${[...named, ...openClubs].map(slugKey).join(" ")} `.replace(/-/g, " ");
		const names = POOL_CLUB_NAMES.Spain ?? [];
		expect(new Set(names.map(slugKey)).size).toBe(names.length);
		for (const name of names) {
			// "<prefix> <town>"
			const town = slugKey(name.slice(name.indexOf(" ") + 1));
			expect(words, name).not.toContain(` ${town.replace(/-/g, " ")} `);
		}
	});
});

describe("GENERATED_GROUPS", () => {
	it("has unique keys, leagues and fixture seeds, England first", () => {
		const n = GENERATED_GROUPS.length;
		expect(n).toBe(14);
		expect(new Set(GENERATED_GROUPS.map((g) => g.key)).size).toBe(n);
		expect(new Set(GENERATED_GROUPS.map((g) => g.leagueApiId)).size).toBe(n);
		expect(new Set(GENERATED_GROUPS.map((g) => g.seed)).size).toBe(n);
		expect(GENERATED_GROUPS.slice(0, 2).map((g) => g.key)).toEqual([
			"pool:A",
			"pool:B",
		]);
		const open = new Set(OPEN_LEAGUES.map((l) => l.leagueApiId));
		expect(GENERATED_GROUPS.some((g) => open.has(g.leagueApiId))).toBe(false);
	});
});
