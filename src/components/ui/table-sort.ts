// Pure helpers of sortable and paged lists (no React): shared by every table with a sort header.

export const PAGE_SIZE = 10;
export const MIN_PAGE_SIZE = 5;

/** Rows that fit between the table top and the bottom of the window; never below MIN_PAGE_SIZE. */
export function fitPageSize({
	viewportHeight,
	tableTop,
	headerHeight,
	rowHeight,
	reserve,
}: {
	viewportHeight: number;
	tableTop: number;
	headerHeight: number;
	rowHeight: number;
	reserve: number;
}): number {
	if (!(rowHeight > 0)) return PAGE_SIZE;
	const rows = Math.floor(
		(viewportHeight - tableTop - headerHeight - reserve) / rowHeight,
	);
	if (!Number.isFinite(rows)) return PAGE_SIZE;
	return Math.max(MIN_PAGE_SIZE, rows);
}

/**
 * One step of the page-size feedback loop. A smaller measurement is taken at once and becomes a
 * ceiling; a larger one may grow the size only up to that ceiling. When the size no longer
 * changes, the chain is over and the ceiling is lifted (infinite) for the next measurement.
 */
export function settlePageSize({
	current,
	measured,
	ceiling,
}: {
	current: number;
	measured: number;
	ceiling: number;
}): { size: number; ceiling: number } {
	if (measured < current) return { size: measured, ceiling: measured };
	const size = Math.max(current, Math.min(measured, ceiling));
	if (size === current) return { size, ceiling: Number.POSITIVE_INFINITY };
	return { size, ceiling };
}

export type SortDir = "desc" | "asc";
export type SortState<K> = { key: K; dir: SortDir } | null;

/** First click on a column sorts descending, the next ascending, then it toggles. */
export function nextSort<K>(state: SortState<K>, key: K): SortState<K> {
	if (state === null || state.key !== key) return { key, dir: "desc" };
	return { key, dir: state.dir === "desc" ? "asc" : "desc" };
}

type Cell = number | string | null;

function compareCells(a: string | number, b: string | number): number {
	if (typeof a === "number" && typeof b === "number") return a - b;
	return String(a).localeCompare(String(b), undefined, {
		numeric: true,
		sensitivity: "base",
	});
}

/** Stable sort by one column; nulls go last in both directions; null state keeps the input order. */
export function sortRows<T, K extends string>(
	rows: readonly T[],
	state: SortState<K>,
	accessors: Record<K, (row: T) => Cell>,
): T[] {
	if (state === null) return [...rows];
	const get = accessors[state.key];
	const sign = state.dir === "desc" ? -1 : 1;
	return rows
		.map((row, index) => ({ row, index, value: get(row) }))
		.sort((a, b) => {
			if (a.value === null || b.value === null) {
				if (a.value === b.value) return a.index - b.index;
				return a.value === null ? 1 : -1;
			}
			return sign * compareCells(a.value, b.value) || a.index - b.index;
		})
		.map((x) => x.row);
}

export function pageOf(index: number, pageSize: number): number {
	return Math.floor(index / pageSize);
}

export function pageCount(n: number, pageSize: number): number {
	return Math.max(1, Math.ceil(n / pageSize));
}

/** The page with the first focus row, else 0. */
export function focusPage<T>(
	rows: readonly T[],
	isFocus: ((row: T) => boolean) | undefined,
	pageSize: number,
): number {
	if (!isFocus) return 0;
	const i = rows.findIndex(isFocus);
	return i < 0 ? 0 : pageOf(i, pageSize);
}
