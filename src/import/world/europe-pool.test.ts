import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { findCareerLeague } from "../../engine/career-leagues";
import {
	hasFlag,
	nationalityCode,
	nationalityLabel,
} from "../../i18n/nationality";
import { OPEN_LEAGUES, OPEN_SEASON } from "../openfootball/leagues";
import {
	normalizeOpenSeason,
	type RawSeason,
	slugKey,
} from "../openfootball/normalize";
import { COUNTRIES, POOL_CLUB_NAMES } from "../synthetic/names";
import { EUROPE_POOL, EUROPE_POOL_CLUBS } from "./europe-pool";
import { GENERATED_GROUPS } from "./groups";
import { SPANISH_GROUPS } from "./spain";

const messages = (locale: string) =>
	JSON.parse(
		readFileSync(join(process.cwd(), "messages", `${locale}.json`), "utf8"),
	);

/** Clubs of every openfootball league of the game. */
const openClubs = OPEN_LEAGUES.flatMap((l) =>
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

describe("the European pool", () => {
	it("has 100 clubs with names of their own", () => {
		const names = EUROPE_POOL_CLUBS.map((c) => c.name);
		expect(names).toHaveLength(100);
		expect(EUROPE_POOL.size).toBe(100);
		for (const name of names) expect(name).toBe(name.trim());
		const own = new Set(names.map(slugKey));
		expect(own.size).toBe(100);
		const others = [
			...openClubs,
			...SPANISH_GROUPS.flatMap((g) => g.clubNames ?? []),
			...Object.values(POOL_CLUB_NAMES).flat(),
		];
		expect(openClubs.length).toBeGreaterThan(200);
		expect(others.filter((n) => own.has(slugKey(n)))).toEqual([]);
	});

	it("holds the clubs of the 2024/25 Champions League from outside the leagues", () => {
		const names = EUROPE_POOL_CLUBS.map((c) => c.name);
		for (const name of [
			"Sparta Praha",
			"Young Boys",
			"Celtic",
			"Club Brugge",
			"Red Bull Salzburg",
			"Sturm Graz",
			"Crvena zvezda",
			"Shakhtar Donetsk",
			"Dinamo Zagreb",
			"Slovan Bratislava",
		])
			expect(names).toContain(name);
	});

	it("takes its clubs from countries without a league, each with a flag and a name in both languages", () => {
		const countries = [...new Set(EUROPE_POOL_CLUBS.map((c) => c.country))];
		expect(countries).toHaveLength(40);
		for (const country of countries) {
			expect(COUNTRIES as string[], country).not.toContain(country);
			const code = nationalityCode(country);
			expect(hasFlag(code), country).toBe(true);
			for (const locale of ["pl", "en"]) {
				const label = nationalityLabel(
					code,
					locale,
					messages(locale).player.nation,
				);
				expect(label, `${country} ${locale}`).toBeTruthy();
				expect(label, `${country} ${locale}`).not.toBe(code);
			}
		}
	});

	it("keeps the numbers of the clubs: they are the keys in every database", () => {
		// Recorded with the first version of the list. Reordering or renaming would put stored clubs
		// under other names than their squads and coaches; new clubs go to the end.
		expect(
			createHash("sha256")
				.update(JSON.stringify(EUROPE_POOL_CLUBS.slice(0, 100)))
				.digest("hex"),
		).toBe("86234a305fcc7dc23c47ebb70c4a9c83451df03b77362c38a64b2bbb773d3359");
	});

	it("is outside the registry of leagues and the generated groups", () => {
		expect(findCareerLeague(EUROPE_POOL.leagueApiId)).toBeUndefined();
		const others = [...GENERATED_GROUPS, ...OPEN_LEAGUES].map(
			(l) => l.leagueApiId,
		);
		expect(others).not.toContain(EUROPE_POOL.leagueApiId);
		expect(GENERATED_GROUPS.map((g) => g.key)).not.toContain(EUROPE_POOL.key);
	});
});
