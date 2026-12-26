import { describe, expect, it } from "vitest";

import { OPEN_LEAGUES } from "../openfootball/leagues";
import { POOL_GROUPS } from "../world/england";
import { missingLeagues } from "./missing";

const all = [...OPEN_LEAGUES, ...POOL_GROUPS].map((l) => l.leagueApiId);

describe("missingLeagues", () => {
	it("lists every open league and pool group of an empty database", () => {
		expect(missingLeagues(new Set())).toEqual(all);
	});

	it("is empty when all of them have squads", () => {
		expect(missingLeagues(new Set(all))).toEqual([]);
	});

	it("lists only the ones an interrupted load left out", () => {
		const loaded = new Set(all.filter((id) => id !== 42 && id !== 900002));
		expect(missingLeagues(loaded)).toEqual([42, 900002]);
	});
});
