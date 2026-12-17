import { describe, expect, it } from "vitest";
import type { Position } from "./attributes";
import {
	bottomHalf,
	drawStartSwap,
	SWAP_MIN_MINUTES,
	startSwapSeed,
} from "./start-swap";

const POSITIONS: Position[] = [
	"Goalkeeper",
	"Defender",
	"Midfielder",
	"Attacker",
];
const squad = Array.from({ length: 20 }, (_, i) => ({
	playerId: i + 1,
	position: POSITIONS[i % 4] as Position,
}));
const pool = Array.from({ length: 60 }, (_, i) => ({
	playerId: 100 + i,
	clubId: 1 + (i % 12),
	position: POSITIONS[i % 4] as Position,
	minutes: 900 + i * 10,
}));
const posOf = new Map([...squad, ...pool].map((p) => [p.playerId, p.position]));

describe("drawStartSwap", () => {
	it("is deterministic and independent of input order", () => {
		const a = drawStartSwap({ seed: 7, squad, pool, excludedIds: new Set() });
		const b = drawStartSwap({
			seed: 7,
			squad: [...squad].reverse(),
			pool: [...pool].reverse(),
			excludedIds: new Set(),
		});
		expect(a).toEqual(b);
	});
	it("returns 3 distinct candidates of the leaving player's position", () => {
		for (let seed = 0; seed < 50; seed++) {
			const d = drawStartSwap({ seed, squad, pool, excludedIds: new Set() });
			expect(d?.candidateIds).toHaveLength(3);
			expect(new Set(d?.candidateIds).size).toBe(3);
			for (const id of d?.candidateIds ?? [])
				expect(posOf.get(id)).toBe(posOf.get(d?.leavingId ?? 0));
		}
	});
	it("never draws excluded ids", () => {
		const excludedIds = new Set(pool.slice(0, 40).map((p) => p.playerId));
		for (let seed = 0; seed < 50; seed++) {
			const d = drawStartSwap({ seed, squad, pool, excludedIds });
			for (const id of d?.candidateIds ?? [])
				expect(excludedIds.has(id)).toBe(false);
		}
	});
	it("never draws a candidate below SWAP_MIN_MINUTES", () => {
		const fringe = pool.map((p, i) => ({
			...p,
			minutes: i % 2 === 0 ? SWAP_MIN_MINUTES - 1 : p.minutes,
		}));
		for (let seed = 0; seed < 50; seed++) {
			const d = drawStartSwap({
				seed,
				squad,
				pool: fringe,
				excludedIds: new Set(),
			});
			for (const id of d?.candidateIds ?? []) expect((id - 100) % 2).toBe(1);
		}
	});
	it("never draws a staying player as the leaving one", () => {
		const stayingIds = new Set(squad.slice(0, 19).map((p) => p.playerId));
		for (let seed = 0; seed < 20; seed++) {
			const d = drawStartSwap({
				seed,
				squad,
				pool,
				excludedIds: new Set(),
				stayingIds,
			});
			expect(d?.leavingId).toBe(20);
		}
	});
	it("returns fewer than 3 candidates for a small pool", () => {
		const small = [
			{
				playerId: 500,
				clubId: 1,
				position: "Defender" as Position,
				minutes: 900,
			},
		];
		const d = drawStartSwap({
			seed: 1,
			squad: [{ playerId: 1, position: "Defender" }],
			pool: small,
			excludedIds: new Set(),
		});
		expect(d).toEqual({ leavingId: 1, candidateIds: [500] });
	});
	it("returns null for an empty pool or squad", () => {
		expect(
			drawStartSwap({ seed: 1, squad, pool: [], excludedIds: new Set() }),
		).toBeNull();
		expect(
			drawStartSwap({ seed: 1, squad: [], pool, excludedIds: new Set() }),
		).toBeNull();
	});
	it("startSwapSeed differs per swap", () => {
		expect(startSwapSeed(1, 1)).not.toBe(startSwapSeed(1, 2));
		expect(startSwapSeed(1, 1)).toBe(startSwapSeed(1, 1));
	});
});

describe("bottomHalf", () => {
	const table = (n: number) =>
		Array.from({ length: n }, (_, i) => ({ clubId: 100 + i, position: i + 1 }));
	it("24 clubs: places 13-24", () => {
		const b = bottomHalf(table(24));
		expect(b).toHaveLength(12);
		expect(Math.min(...b)).toBe(112);
	});
	it("20 clubs: places 11-20", () => {
		const b = bottomHalf(table(20));
		expect(b).toHaveLength(10);
		expect(Math.min(...b)).toBe(110);
	});
});
