"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { HINT_MARK, useHint } from "./hint";
import type { SortState } from "./table-sort";

/** `<th>` with a sort button, `aria-sort` and an arrow on the active column. */
export function SortHeader<K extends string>({
	sortKey,
	sort,
	onSort,
	className,
	align = "left",
	hint,
	children,
}: {
	sortKey: K;
	sort: SortState<K>;
	onSort: (key: K) => void;
	/** Cell classes (padding, weight). */
	className: string;
	align?: "left" | "right";
	/** Explains a column whose name does not; without it the browser only says that it sorts. */
	hint?: string;
	children: ReactNode;
}) {
	const t = useTranslations("common.table");
	const h = useHint(hint);
	const active = sort?.key === sortKey ? sort.dir : null;
	return (
		<th
			aria-sort={
				active === null
					? "none"
					: active === "desc"
						? "descending"
						: "ascending"
			}
			className={className}
		>
			<button
				{...h.props}
				className={`hover:text-foreground inline-flex cursor-pointer items-center gap-0.5 font-semibold focus-visible:outline-2 ${align === "right" ? "flex-row-reverse" : ""}`}
				onClick={() => {
					h.show?.();
					onSort(sortKey);
				}}
				title={hint === undefined ? t("sortBy") : undefined}
				type="button"
			>
				<span className={hint === undefined ? undefined : HINT_MARK}>
					{children}
				</span>
				<span aria-hidden="true" className="text-2xs w-2">
					{active === "desc" ? "▼" : active === "asc" ? "▲" : ""}
				</span>
				{h.element}
			</button>
		</th>
	);
}
