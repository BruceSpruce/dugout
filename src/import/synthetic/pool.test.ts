import { describe, expect, it } from "vitest";

import { POOL_GROUP_SIZE, POOL_GROUPS } from "../world/england";
import { buildPool, kickoffOf, poolClubNames } from "./pool";

describe("poolClubNames", () => {
	it("returns unique names, deterministic per seed", () => {
		const a = poolClubNames(48, 1, new Set());
		expect(new Set(a).size).toBe(48);
		expect(poolClubNames(48, 1, new Set())).toEqual(a);
		expect(poolClubNames(48, 2, new Set())).not.toEqual(a);
	});

	it("avoids names already taken (case-insensitive)", () => {
		const first = poolClubNames(48, 1, new Set());
		const taken = new Set(first.map((n) => n.toUpperCase()));
		const next = poolClubNames(48, 1, taken);
		expect(next.some((n) => first.includes(n))).toBe(false);
	});
});

describe("buildPool", () => {
	const pool = buildPool();

	it("builds both groups with 24 clubs and 552 fixtures each", () => {
		expect(pool).toHaveLength(POOL_GROUPS.length);
		for (const p of pool) {
			expect(p.clubs).toHaveLength(POOL_GROUP_SIZE);
			expect(p.fixtures).toHaveLength(POOL_GROUP_SIZE * (POOL_GROUP_SIZE - 1));
			expect(p.competition.squadSource).toBe("generated");
		}
	});

	it("has unique club names and source keys across groups", () => {
		const clubs = pool.flatMap((p) => p.clubs);
		expect(new Set(clubs.map((c) => c.name)).size).toBe(clubs.length);
		expect(new Set(clubs.map((c) => c.sourceKey)).size).toBe(clubs.length);
		expect(clubs[0]?.sourceKey).toBe("pool:A:1");
	});

	it("has a squad of generated-schema players and a coach per club", () => {
		for (const c of pool.flatMap((p) => p.clubs)) {
			expect(c.squad).toHaveLength(25);
			expect(c.squad[0]?.sourceKey).toMatch(/^gen:pool:[AB]:\d+:2024:1$/);
			expect(c.coach.formation).toBeTruthy();
		}
	});

	it("keys fixtures by group, season, round and home club; dates are weekly", () => {
		const f = pool[0]?.fixtures[0];
		expect(f?.sourceKey).toBe(`pool:A:2024:1:${f?.homeNr}`);
		expect(
			new Set(pool.flatMap((p) => p.fixtures.map((x) => x.sourceKey))).size,
		).toBe(pool.reduce((s, p) => s + p.fixtures.length, 0));
		expect(kickoffOf(2).getTime() - kickoffOf(1).getTime()).toBe(
			7 * 86_400_000,
		);
		expect(kickoffOf(1).toISOString()).toBe("2024-08-10T15:00:00.000Z");
	});

	it("is deterministic and avoids taken names", () => {
		expect(buildPool()).toEqual(pool);
		const taken = new Set(pool.flatMap((p) => p.clubs.map((c) => c.name)));
		const other = buildPool(taken).flatMap((p) => p.clubs.map((c) => c.name));
		expect(other.some((n) => taken.has(n))).toBe(false);
	});

	it("ramps squad quality down with the club number", () => {
		const mean = (nr: number) => {
			const r = (pool[0]?.clubs[nr - 1]?.squad ?? []).flatMap((x) =>
				x.stats.rating === null ? [] : [x.stats.rating],
			);
			return r.reduce((a, b) => a + b, 0) / r.length;
		};
		expect(mean(1)).toBeGreaterThan(mean(POOL_GROUP_SIZE));
	});
});
