import { describe, expect, it } from "vitest";
import type { Position } from "./attributes";
import {
	drawStartSwap,
	START_SWAP_CANDIDATES,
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
		const a = drawStartSwap({
			seed: 7,
			squad,
			pool,
			excludedIds: new Set(),
			candidates: 3,
		});
		const b = drawStartSwap({
			seed: 7,
			squad: [...squad].reverse(),
			pool: [...pool].reverse(),
			excludedIds: new Set(),
			candidates: 3,
		});
		expect(a).toEqual(b);
	});
	it("returns 3 distinct candidates of the leaving player's position", () => {
		for (let seed = 0; seed < 50; seed++) {
			const d = drawStartSwap({
				seed,
				squad,
				pool,
				excludedIds: new Set(),
				candidates: 3,
			});
			expect(d?.candidateIds).toHaveLength(3);
			expect(new Set(d?.candidateIds).size).toBe(3);
			for (const id of d?.candidateIds ?? [])
				expect(posOf.get(id)).toBe(posOf.get(d?.leavingId ?? 0));
		}
	});
	it("never draws excluded ids", () => {
		const excludedIds = new Set(pool.slice(0, 40).map((p) => p.playerId));
		for (let seed = 0; seed < 50; seed++) {
			const d = drawStartSwap({
				seed,
				squad,
				pool,
				excludedIds,
				candidates: 3,
			});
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
				candidates: 3,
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
				candidates: 3,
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
			candidates: 3,
		});
		expect(d).toEqual({ leavingId: 1, candidateIds: [500] });
	});
	it("a smaller number of candidates is the beginning of the same draw", () => {
		const { chosenCountry, randomCountry } = START_SWAP_CANDIDATES;
		for (let seed = 0; seed < 50; seed++) {
			const draw = (candidates: number) =>
				drawStartSwap({
					seed,
					squad,
					pool,
					excludedIds: new Set(),
					candidates,
				});
			const three = draw(3);
			for (const n of [chosenCountry, randomCountry]) {
				const more = draw(n);
				expect(more?.leavingId).toBe(three?.leavingId);
				expect(more?.candidateIds).toHaveLength(n);
				expect(more?.candidateIds.slice(0, 3)).toEqual(three?.candidateIds);
			}
		}
	});
	it("offers the whole pool when it has fewer players of the position", () => {
		const d = drawStartSwap({
			seed: 3,
			squad: [{ playerId: 1, position: "Goalkeeper" }],
			// Two goalkeepers.
			pool: pool.slice(0, 8),
			excludedIds: new Set(),
			candidates: 5,
		});
		expect([...(d?.candidateIds ?? [])].sort()).toEqual([100, 104]);
	});
	it("returns null for an empty pool or squad", () => {
		expect(
			drawStartSwap({
				seed: 1,
				squad,
				pool: [],
				excludedIds: new Set(),
				candidates: 3,
			}),
		).toBeNull();
		expect(
			drawStartSwap({
				seed: 1,
				squad: [],
				pool,
				excludedIds: new Set(),
				candidates: 3,
			}),
		).toBeNull();
	});
	it("startSwapSeed differs per swap", () => {
		expect(startSwapSeed(1, 1)).not.toBe(startSwapSeed(1, 2));
		expect(startSwapSeed(1, 1)).toBe(startSwapSeed(1, 1));
	});
});
