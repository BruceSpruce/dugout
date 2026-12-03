import { describe, expect, it } from "vitest";

import { ATTRIBUTE_IDS, type PlayerAttributeValues } from "./attributes";
import {
	ageAt,
	DEVELOPING_ATTRIBUTES,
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
