import { describe, expect, it } from "vitest";

import { sortRows } from "~/components/ui/table-sort";
import {
	balanceAfter,
	filterMarket,
	gainOver,
	type MarketRow,
	marketAccessors,
	NO_FILTER,
} from "./market-view";

const row = (playerId: number, over: Partial<MarketRow> = {}): MarketRow => ({
	playerId,
	name: `P${playerId}`,
	nationality: null,
	position: "Defender",
	age: 25,
	overall: 60,
	potentialStars: null,
	clubId: 1,
	clubName: "Club",
	tier: 2,
	country: "England",
	price: 10,
	wantsAway: false,
	...over,
});

const ids = (rows: MarketRow[]) => rows.map((r) => r.playerId);

describe("filterMarket", () => {
	const rows = [
		row(1),
		row(2, { position: "Attacker" }),
		row(3, { tier: 3 }),
		row(4, { price: 10.5 }),
	];

	it("keeps everybody without a filter", () => {
		expect(ids(filterMarket(rows, NO_FILTER, 0))).toEqual([1, 2, 3, 4]);
	});

	it("filters by position and league", () => {
		expect(
			ids(filterMarket(rows, { ...NO_FILTER, position: "Attacker" }, 0)),
		).toEqual([2]);
		expect(ids(filterMarket(rows, { ...NO_FILTER, tier: 3 }, 0))).toEqual([3]);
	});

	it("filters by country, together with the other filters", () => {
		const two = [
			...rows,
			row(5, { country: "Spain" }),
			row(6, { country: "Spain", tier: 3 }),
			row(7, { country: null }),
		];
		expect(
			ids(filterMarket(two, { ...NO_FILTER, country: "Spain" }, 0)),
		).toEqual([5, 6]);
		expect(
			ids(filterMarket(two, { ...NO_FILTER, country: "Spain", tier: 3 }, 0)),
		).toEqual([6]);
	});

	it("counts a price equal to the balance as affordable", () => {
		expect(
			ids(filterMarket(rows, { ...NO_FILTER, affordable: true }, 10)),
		).toEqual([1, 2, 3]);
	});
});

describe("comparison with the own starters", () => {
	it("is the difference to the weakest starter of the position", () => {
		expect(gainOver(row(1), { Defender: 55 })).toBe(5);
		expect(gainOver(row(1), { Attacker: 55 })).toBeNull();
	});

	it("sorts players without a starter to compare with last", () => {
		const rows = [
			row(1, { position: "Attacker" }),
			row(2, { overall: 50 }),
			row(3, { overall: 70 }),
		];
		const sorted = sortRows(
			rows,
			{ key: "gain", dir: "desc" },
			marketAccessors({ Defender: 55 }),
		);
		expect(ids(sorted)).toEqual([3, 2, 1]);
	});
});

describe("balanceAfter", () => {
	it("takes the price off and adds an income", () => {
		expect(balanceAfter(30, 12)).toBe(18);
		expect(balanceAfter(30, -12)).toBe(42);
		expect(balanceAfter(12, 12)).toBe(0);
	});
});
