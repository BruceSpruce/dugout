import { describe, expect, it } from "vitest";

import { OPEN_LEAGUES } from "../openfootball/leagues";
import { EUROPE_POOL } from "../world/europe-pool";
import { GENERATED_GROUPS } from "../world/groups";
import { missingLeagues } from "./missing";

const all = [...OPEN_LEAGUES, ...GENERATED_GROUPS, EUROPE_POOL].map(
	(l) => l.leagueApiId,
);

describe("missingLeagues", () => {
	it("lists every open league and generated group of an empty database", () => {
		expect(missingLeagues(new Set())).toEqual(all);
	});

	it("is empty when all of them have squads", () => {
		expect(missingLeagues(new Set(all))).toEqual([]);
	});

	it("lists only the ones an interrupted load left out", () => {
		const loaded = new Set(all.filter((id) => id !== 42 && id !== 900002));
		expect(missingLeagues(loaded)).toEqual([42, 900002]);
	});

	it("lists the Spanish leagues for a database loaded before they existed", () => {
		const loaded = new Set([
			39, 40, 41, 42, 140, 78, 135, 61, 88, 94, 900001, 900002,
		]);
		expect(missingLeagues(loaded)).toEqual([
			141, 435, 436, 875, 876, 877, 878, 879, 900011, 900012, 900013, 900014,
			900015, 900101,
		]);
	});

	it("lists the European pool for a database loaded before it existed", () => {
		expect(missingLeagues(new Set(all.filter((id) => id !== 900101)))).toEqual([
			900101,
		]);
	});
});
