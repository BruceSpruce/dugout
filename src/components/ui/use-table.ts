"use client";

import { useMemo, useState } from "react";

import {
	focusPage,
	nextSort,
	pageCount,
	type SortState,
	sortRows,
} from "./table-sort";

type Options<T, K extends string> = {
	accessors: Record<K, (row: T) => number | string | null>;
	/** The row whose page is open at the start and after every sort change. */
	isFocus?: (row: T) => boolean;
	/** Omitted = no paging, every row visible. */
	pageSize?: number;
};

/** Sorting over the whole list plus optional paging that follows the focus row. */
export function useTable<T, K extends string>(
	rows: readonly T[],
	{ accessors, isFocus, pageSize }: Options<T, K>,
) {
	const [sort, setSort] = useState<SortState<K>>(null);
	const sorted = useMemo(
		() => sortRows(rows, sort, accessors),
		[rows, sort, accessors],
	);
	const size = pageSize ?? Math.max(1, sorted.length);
	const pages = pageSize ? pageCount(sorted.length, size) : 1;
	const [chosen, setChosen] = useState<number | null>(null);
	const page = Math.min(
		chosen ?? focusPage(sorted, isFocus, size),
		Math.max(0, pages - 1),
	);
	const visible = pageSize
		? sorted.slice(page * size, (page + 1) * size)
		: sorted;
	return {
		rows: visible,
		sort,
		onSort: (key: K) => {
			setSort((s) => nextSort(s, key));
			// Back to the focus row's page (computed from the new order on render).
			setChosen(null);
		},
		page,
		setPage: (p: number) => setChosen(Math.max(0, Math.min(p, pages - 1))),
		pages,
	};
}
