import { describe, expect, it } from "vitest";

import {
	ATTRIBUTE_IDS,
	aggregateAttributes,
	type PlayerAttributeValues,
} from "./attributes";
import {
	ageAt,
	coachDevelopmentOffsets,
	DEVELOPING_ATTRIBUTES,
	DEVELOPMENT_MODEL,
	type DevelopPlayerInput,
	developPlayer,
	TRAINING_GROUPS,
} from "./player-development";
import { createRng } from "./rng";

function values(v = 50): PlayerAttributeValues {
	const o = { class: 60 } as PlayerAttributeValues;
	for (const id of ATTRIBUTE_IDS) o[id] = v;
	return o;
}

const base = (over: Partial<DevelopPlayerInput> = {}): DevelopPlayerInput => ({
	values: values(),
	position: "Midfielder",
	age: 26,
	ratedApps: 0,
	avgRating: null,
	coachOffset: 0,
	focusShares: {},
	...over,
});

/** Mean and range of the deltas of `id` over n draws. */
function stats(
	input: DevelopPlayerInput,
	id: (typeof ATTRIBUTE_IDS)[number],
	n = 2000,
) {
	let sum = 0;
	let min = Infinity;
	let max = -Infinity;
	for (let i = 0; i < n; i++) {
		const d = developPlayer(input, createRng(i + 1)).deltas[id];
		sum += d;
		min = Math.min(min, d);
		max = Math.max(max, d);
	}
	return { mean: sum / n, min, max };
}

describe("ageAt", () => {
	it("counts full years on July 1", () => {
		expect(ageAt("2000-07-01", 2025)).toBe(25);
		expect(ageAt("2000-07-02", 2025)).toBe(24);
		expect(ageAt("2000-06-30", 2025)).toBe(25);
		expect(ageAt(null, 2025)).toBeNull();
	});
});

describe("age", () => {
	it("20: U(1, 3)", () => {
		const s = stats(base({ age: 20 }), "passing");
		expect(s.mean).toBeGreaterThan(1.9);
		expect(s.mean).toBeLessThan(2.1);
		expect(s.min).toBeGreaterThanOrEqual(0.9);
		expect(s.max).toBeLessThanOrEqual(3.1);
	});
	it("26: U(-0.5, 0.5)", () => {
		const s = stats(base({ age: 26 }), "passing");
		expect(Math.abs(s.mean)).toBeLessThan(0.05);
		expect(s.min).toBeGreaterThanOrEqual(-0.6);
		expect(s.max).toBeLessThanOrEqual(0.6);
	});
	it("33: pace and stamina U(-3, -1), others U(-1, -1/3)", () => {
		const p = stats(base({ age: 33 }), "pace");
		expect(p.mean).toBeGreaterThan(-2.1);
		expect(p.mean).toBeLessThan(-1.9);
		expect(p.min).toBeGreaterThanOrEqual(-3.1);
		expect(p.max).toBeLessThanOrEqual(-0.9);
		const o = stats(base({ age: 33 }), "passing");
		expect(o.mean).toBeGreaterThan(-0.72);
		expect(o.mean).toBeLessThan(-0.62);
		expect(o.min).toBeGreaterThanOrEqual(-1.1);
		expect(o.max).toBeLessThanOrEqual(-0.2);
	});
	it("unknown age behaves like 24-29", () => {
		const s = stats(base({ age: null }), "passing");
		expect(Math.abs(s.mean)).toBeLessThan(0.05);
		expect(s.max).toBeLessThanOrEqual(0.6);
	});
});

describe("growth towards the potential", () => {
	// Flat 50 with class 60: overall 54. Developing share 0.6.
	const prospect = (age: number, potential: number | null, overall = 54) =>
		base({ age, potential, overall });

	it("gains what is missing to the potential by 24, +-1 of noise", () => {
		// 7.2 missing in 4 years: 7.2 / 4 / 0.6 = 3.
		const s = stats(prospect(20, 61.2), "passing");
		expect(s.mean).toBeCloseTo(3, 1);
		expect(s.min).toBeGreaterThanOrEqual(1.9);
		expect(s.max).toBeLessThanOrEqual(4);
	});
	it("gains between 0 and 3.5 a year", () => {
		expect(stats(prospect(20, 40), "passing").mean).toBeCloseTo(0, 1);
		const { deltas } = developPlayer(prospect(23, 99), () => 0.5);
		for (const id of DEVELOPING_ATTRIBUTES) expect(deltas[id]).toBe(3.5);
	});
	it("computes a missing overall from the attributes", () => {
		const { overall: _, ...input } = prospect(20, 61.2);
		expect(developPlayer(input, createRng(1))).toEqual(
			developPlayer(prospect(20, 61.2), createRng(1)),
		);
	});
	it("reaches the potential by 24", () => {
		let sum = 0;
		const n = 300;
		for (let seed = 1; seed <= n; seed++) {
			let v = values();
			const rng = createRng(seed);
			for (let age = 17; age < 24; age++) {
				const { overall } = aggregateAttributes(v, "Midfielder");
				v = developPlayer(
					{ ...prospect(age, 66, overall), values: v },
					rng,
				).values;
			}
			const { overall } = aggregateAttributes(v, "Midfielder");
			expect(Math.abs(overall - 66)).toBeLessThan(1.5);
			sum += overall;
		}
		expect(sum / n).toBeCloseTo(66, 0);
	});
	it("a null potential, or any from 24 on, changes nothing", () => {
		for (const age of [17, 23, 24, 30, null]) {
			const today = developPlayer(base({ age }), createRng(4));
			const input = { age, overall: 54 };
			expect(
				developPlayer(base({ ...input, potential: null }), createRng(4)),
			).toEqual(today);
			if (age !== null && age < 24) continue;
			expect(
				developPlayer(base({ ...input, potential: 90 }), createRng(4)),
			).toEqual(today);
		}
	});
});

describe("rating bonus", () => {
	const delta = (
		avg: number | null,
		apps: number,
		id: "passing" | "tackling",
	) =>
		developPlayer(base({ avgRating: avg, ratedApps: apps }), createRng(7))
			.deltas[id];
	const noBonus = (id: "passing" | "tackling") => delta(null, 0, id);

	it("6.7 -> 0, 6.8 -> 0.5, 7.2 -> 2 (capped)", () => {
		expect(delta(6.7, 20, "passing")).toBe(noBonus("passing"));
		expect(delta(6.8, 20, "passing") - noBonus("passing")).toBeCloseTo(0.5, 1);
		expect(delta(7.2, 20, "passing") - noBonus("passing")).toBeCloseTo(2, 1);
		expect(delta(9, 20, "passing") - noBonus("passing")).toBeCloseTo(2, 1);
	});
	it("9 apps -> 0; only the position group", () => {
		expect(delta(8, 9, "passing")).toBe(noBonus("passing"));
		expect(delta(8, 20, "tackling")).toBe(noBonus("tackling"));
	});
});

describe("coach", () => {
	it("shifts every developing attribute by the offset", () => {
		const d0 = developPlayer(base({ coachOffset: 0 }), createRng(3)).deltas;
		const up = developPlayer(base({ coachOffset: 1 }), createRng(3)).deltas;
		const down = developPlayer(base({ coachOffset: -1 }), createRng(3)).deltas;
		for (const id of DEVELOPING_ATTRIBUTES) {
			expect(up[id] - d0[id]).toBeCloseTo(1, 1);
			expect(down[id] - d0[id]).toBeCloseTo(-1, 1);
		}
	});
});

describe("coachDevelopmentOffsets (release-v0-1-0 #24)", () => {
	/** A league of n coaches with results 0..n-1 (club ids from `from`), optionally shuffled. */
	const league = (n: number, league = 1, from = 1) =>
		Array.from({ length: n }, (_, i) => ({
			clubId: from + i,
			league,
			seasonResult: i - (n - 1) / 2,
		}));

	it("coachMax is 1 (PRD: coach ±1)", () => {
		expect(DEVELOPMENT_MODEL.coachMax).toBe(1);
	});

	it("the median coach gets exactly 0; in a league of 24 at most 1/23", () => {
		// The user's coach (club 100, 0 accumulated points: they do not enter) at the median of 23.
		const odd = [
			...league(22),
			{ clubId: 100, league: 1, seasonResult: 0.05 },
		].map((s) =>
			s.clubId <= 11 ? { ...s, seasonResult: s.seasonResult - 1 } : s,
		);
		const lower = odd.filter((s) => s.seasonResult < 0.05).length;
		expect(lower).toBe(11);
		expect(coachDevelopmentOffsets(odd).get(100)).toBe(0);
		const even = [...league(23), { clubId: 100, league: 1, seasonResult: 0.3 }];
		const off = coachDevelopmentOffsets(even).get(100) ?? Number.NaN;
		expect(Math.abs(off)).toBeLessThanOrEqual(1 / 23 + 1e-12);
	});

	it("best +1, weakest −1, linear in between", () => {
		const off = coachDevelopmentOffsets(league(5).reverse());
		expect([1, 2, 3, 4, 5].map((c) => off.get(c))).toEqual([
			-1, -0.5, 0, 0.5, 1,
		]);
		const half = coachDevelopmentOffsets(league(5), 0.5);
		expect(half.get(5)).toBe(0.5);
		expect(half.get(1)).toBe(-0.5);
	});

	it("ties get equal (mid-rank) offsets; all equal -> 0", () => {
		const off = coachDevelopmentOffsets([
			{ clubId: 1, league: 1, seasonResult: 3 },
			{ clubId: 2, league: 1, seasonResult: -2 },
			{ clubId: 3, league: 1, seasonResult: -2 },
			{ clubId: 4, league: 1, seasonResult: 1 },
		]);
		// Ranks 1.5, 1.5, 3, 4.
		expect(off.get(2)).toBe(off.get(3));
		expect(off.get(2)).toBeCloseTo(-2 / 3, 12);
		expect(off.get(4)).toBeCloseTo(1 / 3, 12);
		expect(off.get(1)).toBe(1);
		const flat = coachDevelopmentOffsets(
			[1, 2, 3, 4].map((clubId) => ({ clubId, league: 1, seasonResult: 0.7 })),
		);
		expect([...flat.values()]).toEqual([0, 0, 0, 0]);
	});

	it("offsets of a league sum to 0", () => {
		const seats = [7, -1.5, 2.25, 2.25, -9, 0.1, 3, 3, 3, -0.4, 12].map(
			(seasonResult, i) => ({ clubId: i + 1, league: 1, seasonResult }),
		);
		const sum = [...coachDevelopmentOffsets(seats).values()].reduce(
			(a, b) => a + b,
			0,
		);
		expect(Math.abs(sum)).toBeLessThanOrEqual(1e-12);
	});

	it("leagues are independent", () => {
		const a = league(4, 1, 1);
		const b = league(6, 2, 11);
		const both = coachDevelopmentOffsets([...b, ...a]);
		const onlyA = coachDevelopmentOffsets(a);
		const onlyB = coachDevelopmentOffsets(b);
		for (const [c, o] of [...onlyA, ...onlyB]) expect(both.get(c)).toBe(o);
		expect(both.size).toBe(10);
	});

	it("a league of one coach -> 0; an empty list -> an empty map", () => {
		expect(
			coachDevelopmentOffsets([{ clubId: 9, league: 3, seasonResult: 4 }]).get(
				9,
			),
		).toBe(0);
		expect(coachDevelopmentOffsets([]).size).toBe(0);
	});

	it("depends only on the order of the results in the league (tier and points play no part)", () => {
		// The same results in a league with other ids (e.g. after promotion): the same offsets.
		const top = coachDevelopmentOffsets(league(5, 39, 1));
		const bottom = coachDevelopmentOffsets(league(5, 42, 1));
		expect(bottom).toEqual(top);
		// A monotone rescale of the results keeps the offsets.
		const scaled = coachDevelopmentOffsets(
			league(5, 1, 1).map((s) => ({
				...s,
				seasonResult: 3 * s.seasonResult + 40,
			})),
		);
		expect(scaled).toEqual(top);
	});
});

describe("training", () => {
	const sum = (d: Record<string, number>) =>
		DEVELOPING_ATTRIBUTES.reduce((s, id) => s + (d[id] ?? 0), 0);

	it("moves 50% of the positive deltas outside the group, sum unchanged", () => {
		const input = base({ age: 26 });
		const a = developPlayer(input, createRng(5)).deltas;
		const b = developPlayer(
			{ ...input, focusShares: { attack: 1 } },
			createRng(5),
		).deltas;
		expect(Math.abs(sum(a) - sum(b))).toBeLessThan(1);
		const group = TRAINING_GROUPS.attack;
		const gainA = group.reduce((s, id) => s + a[id], 0);
		const gainB = group.reduce((s, id) => s + b[id], 0);
		const outside = DEVELOPING_ATTRIBUTES.filter((id) => !group.includes(id));
		const outsideA = outside.reduce((s, id) => s + Math.max(0, a[id]), 0);
		expect(gainB - gainA).toBeCloseTo(0.5 * outsideA, 0);
	});
	it("mixed focuses take their pools from the deltas before training", () => {
		// rng 0.5 at 26 = age delta 0, coach +1: every developing attribute starts at +1.
		// attack and defense 50% each: pool = 0.5 x 0.5 x 13 = 3.25 per focus, i.e. +0.8125 per
		// group attribute; each attribute outside a group gives 0.25 of its +1 to the other focus.
		const { deltas } = developPlayer(
			base({ coachOffset: 1, focusShares: { attack: 0.5, defense: 0.5 } }),
			() => 0.5,
		);
		for (const id of [...TRAINING_GROUPS.attack, ...TRAINING_GROUPS.defense])
			expect(deltas[id]).toBe(1.6); // 1 - 0.25 + 0.8125 = 1.5625
		for (const id of TRAINING_GROUPS.creativity) expect(deltas[id]).toBe(0.5);
		expect(sum(deltas)).toBeCloseTo(17, 0);
	});
	it("does not move declines", () => {
		const input = base({ age: 33 });
		const a = developPlayer(input, createRng(5)).deltas;
		const b = developPlayer(
			{ ...input, focusShares: { attack: 1, physical: 1 } },
			createRng(5),
		).deltas;
		expect(b).toEqual(a);
	});
	it("balanced or missing = no shift", () => {
		const a = developPlayer(base({ age: 20 }), createRng(5)).deltas;
		const b = developPlayer(
			base({ age: 20, focusShares: { balanced: 1 } }),
			createRng(5),
		).deltas;
		expect(b).toEqual(a);
	});
});

describe("limits", () => {
	it("caps delta at +-4 and the value to [1, 99.9]", () => {
		const hi = developPlayer(
			base({
				age: 20,
				coachOffset: 1,
				ratedApps: 30,
				avgRating: 9,
				position: "Midfielder",
			}),
			createRng(1),
		);
		for (const id of DEVELOPING_ATTRIBUTES)
			expect(hi.deltas[id]).toBeLessThanOrEqual(4);
		const top = developPlayer(
			base({ age: 20, values: values(99.5) }),
			createRng(1),
		);
		const low = developPlayer(
			base({ age: 33, values: values(1.2) }),
			createRng(1),
		);
		for (const id of DEVELOPING_ATTRIBUTES) {
			expect(top.values[id]).toBeLessThanOrEqual(99.9);
			expect(low.values[id]).toBeGreaterThanOrEqual(1);
		}
		// extreme raw delta is capped
		const big = developPlayer(base({ age: 20, coachOffset: 50 }), createRng(1));
		for (const id of DEVELOPING_ATTRIBUTES) expect(big.deltas[id]).toBe(4);
	});
	it("applied delta matches the stored tenths exactly", () => {
		for (let s = 1; s <= 50; s++) {
			const v = values(1 + (s % 7) * 16.3);
			const r = developPlayer(
				base({ age: 20 + (s % 15), values: v }),
				createRng(s),
			);
			for (const id of ATTRIBUTE_IDS) {
				expect(Math.round(r.values[id] * 10)).toBe(
					Math.round(v[id] * 10) + Math.round(r.deltas[id] * 10),
				);
			}
		}
	});
	it("injuryProneness and class stay unchanged", () => {
		const r = developPlayer(base({ age: 20 }), createRng(2));
		expect(r.values.injuryProneness).toBe(50);
		expect(r.deltas.injuryProneness).toBe(0);
		expect(r.values.class).toBe(60);
	});
});

describe("determinism", () => {
	it("same seed, same result", () => {
		const a = developPlayer(base({ age: 21 }), createRng(9));
		const b = developPlayer(base({ age: 21 }), createRng(9));
		expect(b).toEqual(a);
	});
});
