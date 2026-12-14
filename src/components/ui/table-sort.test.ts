import { describe, expect, it } from "vitest";

import {
	fitPageSize,
	focusPage,
	nextSort,
	pageCount,
	pageOf,
	type SortState,
	sortRows,
} from "./table-sort";

type Row = { id: number; n: number | null; s: string };
const rows: Row[] = [
	{ id: 1, n: 5, s: "b" },
	{ id: 2, n: null, s: "a" },
	{ id: 3, n: 9, s: "c" },
	{ id: 4, n: 5, s: "d" },
];
const acc = { n: (r: Row) => r.n, s: (r: Row) => r.s };

describe("nextSort", () => {
	it("cycles desc, asc, desc and resets on a new key", () => {
		let s: SortState<"n" | "s"> = null;
		s = nextSort(s, "n");
		expect(s).toEqual({ key: "n", dir: "desc" });
		s = nextSort(s, "n");
		expect(s).toEqual({ key: "n", dir: "asc" });
		s = nextSort(s, "n");
		expect(s).toEqual({ key: "n", dir: "desc" });
		expect(nextSort(s, "s")).toEqual({ key: "s", dir: "desc" });
	});
});

describe("sortRows", () => {
	it("keeps the input order for null state", () => {
		expect(sortRows(rows, null, acc).map((r) => r.id)).toEqual([1, 2, 3, 4]);
	});
	it("sorts stably with nulls last in both directions", () => {
		expect(
			sortRows(rows, { key: "n", dir: "desc" }, acc).map((r) => r.id),
		).toEqual([3, 1, 4, 2]);
		expect(
			sortRows(rows, { key: "n", dir: "asc" }, acc).map((r) => r.id),
		).toEqual([1, 4, 3, 2]);
	});
	it("sorts strings", () => {
		expect(
			sortRows(rows, { key: "s", dir: "asc" }, acc).map((r) => r.id),
		).toEqual([2, 1, 3, 4]);
	});
	it("does not mutate the input", () => {
		const copy = [...rows];
		sortRows(rows, { key: "n", dir: "desc" }, acc);
		expect(rows).toEqual(copy);
	});
});

describe("paging", () => {
	it("computes pages", () => {
		expect(pageOf(9, 10)).toBe(0);
		expect(pageOf(10, 10)).toBe(1);
		expect(pageCount(0, 10)).toBe(1);
		expect(pageCount(21, 10)).toBe(3);
	});
	it("keeps the first row of the chosen page on screen after a size change", () => {
		expect(pageOf(30, 16)).toBe(1);
		expect(pageOf(30, 10)).toBe(3);
	});
	it("focuses the page of the first focus row", () => {
		const list = Array.from({ length: 30 }, (_, i) => i);
		expect(focusPage(list, (x) => x === 23, 10)).toBe(2);
		expect(focusPage(list, (x) => x === 99, 10)).toBe(0);
		expect(focusPage(list, undefined, 10)).toBe(0);
	});
});

describe("fitPageSize", () => {
	const base = {
		viewportHeight: 900,
		tableTop: 200,
		headerHeight: 40,
		rowHeight: 36,
		reserve: 64,
	};
	it("fits whole rows into the free height", () => {
		expect(fitPageSize(base)).toBe(16);
	});
	it("never goes below the minimum", () => {
		expect(fitPageSize({ ...base, tableTop: 800 })).toBe(5);
		expect(fitPageSize({ ...base, viewportHeight: 300 })).toBe(5);
	});
	it("falls back to the default for a zero row height", () => {
		expect(fitPageSize({ ...base, rowHeight: 0 })).toBe(10);
	});
});
