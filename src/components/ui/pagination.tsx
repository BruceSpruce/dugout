"use client";

import { useTranslations } from "next-intl";

import { Button } from "./button";

/** Prev/next and "page x of n"; hidden when there is one page. */
export function Pagination({
	page,
	pages,
	onPage,
}: {
	page: number;
	pages: number;
	onPage: (page: number) => void;
}) {
	const t = useTranslations("common.pagination");
	if (pages <= 1) return null;
	return (
		<nav
			aria-label={t("label")}
			className="mt-2 flex items-center justify-end gap-2 text-sm"
		>
			<Button
				disabled={page <= 0}
				onClick={() => onPage(page - 1)}
				size="sm"
				type="button"
				variant="secondary"
			>
				{t("prev")}
			</Button>
			<span className="tabular-nums">
				{t("page", { page: page + 1, pages })}
			</span>
			<Button
				disabled={page >= pages - 1}
				onClick={() => onPage(page + 1)}
				size="sm"
				type="button"
				variant="secondary"
			>
				{t("next")}
			</Button>
		</nav>
	);
}
