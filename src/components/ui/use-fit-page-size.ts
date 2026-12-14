"use client";

import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";

import { fitPageSize, PAGE_SIZE } from "./table-sort";

/** Pager bar (`mt-2` + `sm` buttons) plus the bottom margin, in rem. */
const RESERVE_REM = 4;

/**
 * Measures how many rows of the table behind `ref` fit between its top and the bottom of the
 * window; re-measured after every render and on window resize. Starts at PAGE_SIZE.
 */
export function useFitPageSize() {
	const ref = useRef<HTMLTableElement | null>(null);
	const [pageSize, setPageSize] = useState(PAGE_SIZE);

	const measure = useCallback(() => {
		const table = ref.current;
		const row = table?.querySelector("tbody tr");
		if (!table || !row) return;
		const rem = Number.parseFloat(
			getComputedStyle(document.documentElement).fontSize,
		);
		const next = fitPageSize({
			viewportHeight: window.innerHeight,
			tableTop: table.getBoundingClientRect().top + window.scrollY,
			headerHeight: table.tHead?.getBoundingClientRect().height ?? 0,
			rowHeight: row.getBoundingClientRect().height,
			reserve: RESERVE_REM * (Number.isFinite(rem) ? rem : 16),
		});
		setPageSize((current) => (current === next ? current : next));
	}, []);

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
