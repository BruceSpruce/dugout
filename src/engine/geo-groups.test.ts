import { describe, expect, it } from "vitest";

import {
	assignGroups,
	type GeoClub,
	type GeoGroup,
	squaredDistance,
} from "./geo-groups";
import { shuffled } from "./league-cup";
import { createRng } from "./rng";

const randomPoint = (rng: () => number) => ({
	lat: 36 + rng() * 8,
	lon: -9 + rng() * 12,
});

const world = (seed: number, count: number, size: number) => {
	const rng = createRng(seed);
	const groups: GeoGroup[] = Array.from({ length: count }, (_, i) => ({
		leagueApiId: 875 + i,
		size,
		...randomPoint(rng),
	}));
	const clubs: GeoClub[] = Array.from({ length: count * size }, (_, i) => ({
		clubId: i + 1,
		...randomPoint(rng),
	}));
	return { clubs, groups };
};

const costOf = (
	clubs: GeoClub[],
	groups: GeoGroup[],
	of: Map<number, number>,
) =>
	clubs.reduce((sum, c) => {
		const group = groups.find((g) => g.leagueApiId === of.get(c.clubId));
		if (!group) throw new Error(`club ${c.clubId} has no group`);
		return sum + squaredDistance(c, group);
	}, 0);

/** Smallest sum over every assignment. */
function bruteForce(clubs: GeoClub[], groups: GeoGroup[]): number {
	const free = groups.map((g) => g.size);
	const walk = (i: number): number => {
		const club = clubs[i];
		if (!club) return 0;
		let best = Number.POSITIVE_INFINITY;
		groups.forEach((g, k) => {
			if (!free[k]) return;
			free[k]--;
			best = Math.min(best, squaredDistance(club, g) + walk(i + 1));
			free[k]++;
		});
		return best;
	};
	return walk(0);
}

describe("squaredDistance", () => {
	it("is about 505 km between Madrid and Barcelona", () => {
		const km =
			Math.sqrt(
				squaredDistance({ lat: 40.42, lon: -3.7 }, { lat: 41.39, lon: 2.17 }),
			) / 1000;
		expect(km).toBeGreaterThan(495);
		expect(km).toBeLessThan(515);
	});
});

describe("assignGroups", () => {
	it("finds the smallest sum of all assignments", () => {
		for (let seed = 1; seed <= 40; seed++) {
			const { clubs, groups } = world(seed, 3, 3);
			const of = assignGroups(clubs, groups);
			expect(costOf(clubs, groups, of), `seed ${seed}`).toBe(
				bruteForce(clubs, groups),
			);
		}
	});

	it("fills 5 groups of 18 so that no swap of two clubs is shorter", () => {
		for (let seed = 1; seed <= 20; seed++) {
			const { clubs, groups } = world(seed, 5, 18);
			const of = assignGroups(clubs, groups);
			for (const g of groups) {
				expect(
					[...of.values()].filter((id) => id === g.leagueApiId),
				).toHaveLength(18);
			}
			const groupOf = (c: GeoClub) =>
				groups.find((g) => g.leagueApiId === of.get(c.clubId)) as GeoGroup;
			for (const a of clubs) {
				for (const b of clubs) {
					const [ga, gb] = [groupOf(a), groupOf(b)];
					const now = squaredDistance(a, ga) + squaredDistance(b, gb);
					const swapped = squaredDistance(a, gb) + squaredDistance(b, ga);
					if (swapped < now)
						throw new Error(`seed ${seed}: swap ${a.clubId} and ${b.clubId}`);
				}
			}
		}
	});

	it("does not depend on the input order, also with clubs of one town", () => {
		const { clubs, groups } = world(7, 5, 18);
		const towns = clubs.map((c, i) => ({
			...(clubs[i % 6] as GeoClub),
			clubId: c.clubId,
		}));
		for (const list of [clubs, towns]) {
			const expected = [...assignGroups(list, groups)];
			for (let seed = 1; seed <= 10; seed++) {
				const rng = createRng(seed);
				expect([
					...assignGroups(shuffled(list, rng), shuffled(groups, rng)),
				]).toEqual(expected);
			}
		}
	});

	it("places 90 clubs in 5 groups in under 50 ms", () => {
		const { clubs, groups } = world(3, 5, 18);
		assignGroups(clubs, groups);
		const times = Array.from({ length: 5 }, () => {
			const start = performance.now();
			assignGroups(clubs, groups);
			return performance.now() - start;
		});
		expect(Math.min(...times)).toBeLessThan(50);
	});

	it("throws when the numbers do not match or a club is given twice", () => {
		const { clubs, groups } = world(1, 2, 3);
		expect(() => assignGroups(clubs.slice(1), groups)).toThrow(/5 clubs for 6/);
		const twice = [...clubs.slice(1), clubs[1] as GeoClub];
		expect(() => assignGroups(twice, groups)).toThrow(/twice/);
	});
});
