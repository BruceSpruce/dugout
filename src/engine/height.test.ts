import { describe, expect, it } from "vitest";
import type { Position } from "./attributes";
import { drawHeight, HEIGHT_MODEL } from "./height";

const POSITIONS = Object.keys(HEIGHT_MODEL) as Position[];

describe("drawHeight", () => {
	it("is deterministic for the same seed", () => {
		for (const p of POSITIONS) {
			expect(drawHeight(p, "gen:x:2024:1")).toBe(drawHeight(p, "gen:x:2024:1"));
		}
	});

	it("varies between seeds", () => {
		const values = new Set<number>();
		for (let i = 0; i < 50; i++) values.add(drawHeight("Defender", `k${i}`));
		expect(values.size).toBeGreaterThan(5);
	});

	it("returns integers within [min, max] for every position", () => {
		for (const p of POSITIONS) {
			const { min, max } = HEIGHT_MODEL[p];
			for (let i = 0; i < 2000; i++) {
				const h = drawHeight(p, `seed-${i}`);
				expect(Number.isInteger(h)).toBe(true);
				expect(h).toBeGreaterThanOrEqual(min);
				expect(h).toBeLessThanOrEqual(max);
			}
		}
	});

	it("has a sample mean and sd close to the model", () => {
		for (const p of POSITIONS) {
			const n = 5000;
			const xs = Array.from({ length: n }, (_, i) => drawHeight(p, `s${i}`));
			const mean = xs.reduce((a, b) => a + b, 0) / n;
			const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
			expect(Math.abs(mean - HEIGHT_MODEL[p].mean)).toBeLessThan(0.4);
			expect(Math.abs(sd - HEIGHT_MODEL[p].sd)).toBeLessThan(0.6);
		}
	});
});
