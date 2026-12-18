"use client";

import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";

import { fitPageSize, PAGE_SIZE, settlePageSize } from "./table-sort";

/** Pager bar (`mt-2` + `sm` buttons) plus the bottom margin, in rem. */
const RESERVE_REM = 4;

/**
 * Measures how many rows of the table behind `ref` fit between its top and the bottom of the
 * window; re-measured after every render and on window resize. Starts at PAGE_SIZE.
 *
 * Rows of different heights move between pages, so a new size can show rows that measure
 * differently and flip the size back (A -> B -> A, an endless render loop). `ceiling` stops
 * that: after a shrink the size may not grow past the smaller value. It lasts for one chain of
 * self-caused renders only; once the size stops changing it is lifted, so a later page, sort
 * or resize measures afresh.
 */
export function useFitPageSize() {
	const ref = useRef<HTMLTableElement | null>(null);
	const [pageSize, setPageSize] = useState(PAGE_SIZE);
	const ceiling = useRef(Number.POSITIVE_INFINITY);

	const measure = useCallback(() => {
		const table = ref.current;
		const row = table?.querySelector("tbody tr");
		if (!table || !row) return;
		const rem = Number.parseFloat(
			getComputedStyle(document.documentElement).fontSize,
		);
		const measured = fitPageSize({
			viewportHeight: window.innerHeight,
			tableTop: table.getBoundingClientRect().top + window.scrollY,
			headerHeight: table.tHead?.getBoundingClientRect().height ?? 0,
			rowHeight: row.getBoundingClientRect().height,
			reserve: RESERVE_REM * (Number.isFinite(rem) ? rem : 16),
		});
		const settled = settlePageSize({
			current: pageSize,
			measured,
			ceiling: ceiling.current,
		});
		ceiling.current = settled.ceiling;
		setPageSize(settled.size);
	}, [pageSize]);

	// No dependency array: the row count changes with the page, sort and tab, all renders.
	useLayoutEffect(() => {
		measure();
	});

	useEffect(() => {
		window.addEventListener("resize", measure);
		return () => window.removeEventListener("resize", measure);
	}, [measure]);

	return { ref, pageSize };
}
