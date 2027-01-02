import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { nationalityCode } from "../../i18n/nationality";
import { POOL_GROUP_SIZE, POOL_GROUPS } from "../world/england";
import { EUROPE_POOL } from "../world/europe-pool";
import { GENERATED_GROUPS } from "../world/groups";
import { SPANISH_GROUPS } from "../world/spain";
import { buildEuropePool, buildPool, kickoffOf, poolClubNames } from "./pool";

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

describe("buildPool, England", () => {
	const pool = buildPool(new Set(), POOL_GROUPS);

	it("gives the pool every existing database has (names, players, coaches, fixtures)", () => {
		// Recorded before the generator took other countries. A new value means that a repeated
		// pool:generate changes the clubs and players of stored careers' source data.
		const data = pool.map(({ competition, clubs, fixtures }) => ({
			competition,
			clubs,
			fixtures,
		}));
		expect(
			createHash("sha256").update(JSON.stringify(data)).digest("hex"),
		).toBe("72711b7993f9663aeb4debd440a53c9ac53e5d9c93affe2c4531992c18ba18bf");
	});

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
		expect(buildPool(new Set(), POOL_GROUPS)).toEqual(pool);
		const taken = new Set(pool.flatMap((p) => p.clubs.map((c) => c.name)));
		const other = buildPool(taken, POOL_GROUPS).flatMap((p) =>
			p.clubs.map((c) => c.name),
		);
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

describe("buildPool, every country", () => {
	const all = buildPool();
	const spain = all.filter((p) => p.group.country === "Spain");
	const names = (plans: typeof all) =>
		plans.flatMap((p) => p.clubs.map((c) => c.name));

	it("builds every group complete, with unique names and source keys", () => {
		expect(all.map((p) => p.group)).toEqual(GENERATED_GROUPS);
		for (const { group, clubs, fixtures, competition } of all) {
			const n = group.size;
			expect(clubs).toHaveLength(n);
			expect(fixtures).toHaveLength(n * (n - 1));
			expect(Math.max(...fixtures.map((f) => f.round))).toBe(2 * (n - 1));
			expect(new Set(fixtures.map((f) => `${f.homeNr}-${f.awayNr}`)).size).toBe(
				n * (n - 1),
			);
			expect(new Set(fixtures.map((f) => `${f.round}-${f.homeNr}`)).size).toBe(
				n * (n - 1),
			);
			expect(competition.startsOn).toBe("2024-08-10");
			for (const c of clubs) expect(c.squad).toHaveLength(25);
		}
		const unique = (keys: string[]) =>
			expect(new Set(keys).size).toBe(keys.length);
		unique(names(all).map((n) => n.toLowerCase()));
		unique(all.flatMap((p) => p.clubs.map((c) => c.sourceKey)));
		unique(
			all.flatMap((p) =>
				p.clubs.flatMap((c) => c.squad.map((x) => x.sourceKey)),
			),
		);
		unique(all.flatMap((p) => p.fixtures.map((f) => f.sourceKey)));
	});

	it("ends the Spanish seasons after 38 and 34 weekly rounds", () => {
		const endsOn = (id: number) =>
			spain.find((p) => p.group.leagueApiId === id)?.competition.endsOn;
		expect(endsOn(435)).toBe("2025-04-26");
		expect(endsOn(879)).toBe("2025-03-29");
		expect(endsOn(900015)).toBe("2025-03-29");
	});

	it("keys clubs, players and matches of the Spanish groups", () => {
		const of = (id: number) => spain.find((p) => p.group.leagueApiId === id);
		expect(of(435)?.clubs[0]?.sourceKey).toBe("es:435:1");
		expect(of(435)?.clubs[0]?.squad[0]?.sourceKey).toBe("gen:es:435:1:2024:1");
		expect(of(435)?.clubs.map((c) => c.name)).toEqual(
			SPANISH_GROUPS[0]?.clubNames,
		);
		expect(of(900015)?.clubs[17]?.sourceKey).toBe("pool:ES-E:18");
		const f = of(900011)?.fixtures[0];
		expect(f?.sourceKey).toBe(`pool:ES-A:2024:1:${f?.homeNr}`);
	});

	it("narrows the strength ramp by the spread of the group, nothing else", () => {
		const [first] = SPANISH_GROUPS;
		if (!first) throw new Error("no groups");
		const gap = (strengthSpread?: number) => {
			const [plan] = buildPool(new Set(), [{ ...first, strengthSpread }]);
			if (!plan) throw new Error("no plan");
			const rating = (from: number, to?: number) => {
				const r = plan.clubs
					.slice(from, to)
					.flatMap((c) => c.squad.flatMap((x) => x.stats.rating ?? []));
				return r.reduce((a, b) => a + b, 0) / r.length;
			};
			return { gap: rating(0, 5) - rating(-5), fixtures: plan.fixtures };
		};
		const full = gap();
		expect(gap(1)).toEqual(full);
		expect(gap(0.2).gap).toBeGreaterThan(0);
		expect(gap(0.2).gap).toBeLessThan(full.gap / 2);
		expect(gap(0.2).fixtures).toEqual(full.fixtures);
	});

	it("does not change a group with the groups around it", () => {
		const groups = (count: number) => GENERATED_GROUPS.slice(0, count);
		// England alone, the named leagues, and the pool without its last group.
		for (const count of [2, 9, 13])
			expect(buildPool(new Set(), groups(count))).toEqual(all.slice(0, count));
		expect(buildPool(new Set(), SPANISH_GROUPS)).toEqual(spain);
	});

	it("is the same when its own named clubs are already in the database", () => {
		const stored = new Set(SPANISH_GROUPS.flatMap((g) => g.clubNames ?? []));
		expect(buildPool(stored)).toEqual(all);
	});

	it("never invents a configured name", () => {
		const pool = SPANISH_GROUPS.filter((g) => !g.clubNames);
		const invented = names(buildPool(new Set(), pool)).slice(0, 18);
		const [first] = SPANISH_GROUPS;
		if (!first) throw new Error("no groups");
		const clash = { ...first, size: 18, clubNames: invented };
		const built = names(buildPool(new Set(), [...pool, clash]));
		expect(new Set(built).size).toBe(built.length);
	});

	it("rejects a list of names of another length than the group", () => {
		const [first] = SPANISH_GROUPS;
		if (!first) throw new Error("no groups");
		expect(() => buildPool(new Set(), [{ ...first, size: 18 }])).toThrow(
			"es:435",
		);
	});

	it("gives Spanish clubs mostly Spanish players and coaches", () => {
		const share = (xs: { nationality: string }[]) =>
			xs.filter((x) => x.nationality === "Spain").length / xs.length;
		const clubs = spain.flatMap((p) => p.clubs);
		expect(clubs.every((c) => c.country === "Spain")).toBe(true);
		expect(share(clubs.flatMap((c) => c.squad))).toBeGreaterThan(0.65);
		expect(share(clubs.map((c) => c.coach))).toBeGreaterThan(0.6);
	});

	it("ramps the squads of every group down with the club number", () => {
		const mean = (squad: { stats: { rating: number | null } }[]) => {
			const r = squad.flatMap((x) => x.stats.rating ?? []);
			return r.reduce((a, b) => a + b, 0) / r.length;
		};
		for (const { group, clubs } of all) {
			const third = Math.floor(clubs.length / 3);
			const part = (from: number, to?: number) =>
				mean(clubs.slice(from, to).flatMap((c) => c.squad));
			expect(part(0, third), group.key).toBeGreaterThan(part(-third));
		}
	});
});

describe("buildEuropePool", () => {
	const plan = buildEuropePool();

	it("is one competition of 100 clubs of their own countries without fixtures", () => {
		expect(plan.competition).toMatchObject({
			leagueApiId: 900101,
			season: 2024,
			country: "Europe",
			squadSource: "generated",
		});
		expect(plan.fixtures).toEqual([]);
		expect(plan.clubs).toHaveLength(100);
		expect(plan.clubs.map((c) => [c.sourceKey, c.name, c.country])).toEqual(
			EUROPE_POOL.clubs.map((c, i) => [`pool:EU:${i + 1}`, c.name, c.country]),
		);
		expect(buildEuropePool()).toEqual(plan);
	});

	it("gives every club a full squad with the minutes of a season", () => {
		for (const c of plan.clubs) {
			expect(c.squad).toHaveLength(25);
			const minutes = c.squad.reduce((sum, p) => sum + p.stats.minutes, 0);
			expect(minutes, c.name).toBeGreaterThan(8 * 90 * EUROPE_POOL.rounds);
			expect(c.squad.every((p) => p.stats.minutes <= 90 * 34)).toBe(true);
		}
		const keys = plan.clubs.flatMap((c) => c.squad.map((p) => p.sourceKey));
		expect(new Set(keys).size).toBe(2500);
	});

	it("takes most people from the country of their club and the rest from known ones", () => {
		const home = plan.clubs.flatMap((c) =>
			c.squad.map((p) => p.nationality === c.country),
		);
		const share = home.filter(Boolean).length / home.length;
		expect(share).toBeGreaterThan(0.65);
		expect(share).toBeLessThan(0.75);
		for (const c of plan.clubs)
			for (const p of [...c.squad, c.coach])
				expect(nationalityCode(p.nationality), p.nationality).not.toBeNull();
	});
});
