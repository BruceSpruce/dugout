"use client";

import { useTranslations } from "next-intl";

import type { FormResult } from "~/server/game/standings";

const COLOR: Record<FormResult, string> = {
	W: "bg-green-600",
	D: "bg-yellow-500",
	L: "bg-red-600",
};

/** Flashscore form: grey "?" for the next match, then the latest results, newest first. */
export function FormStrip({
	form,
	next,
}: {
	form: FormResult[];
	next: boolean;
}) {
	const t = useTranslations("common.table");
	const box =
		"inline-flex h-5 w-5 items-center justify-center rounded-sm text-[11px] font-bold text-white";
	return (
		<span className="inline-flex gap-0.5">
			{next ? (
				<span className={`${box} bg-gray-500`} title={t("nextMatch")}>
					?
				</span>
			) : null}
			{form.map((r, i) => (
				<span
					className={`${box} ${COLOR[r]}`}
					// biome-ignore lint/suspicious/noArrayIndexKey: fixed-order list, no reordering
					key={i}
					title={t(`resultName.${r}`)}
				>
					{t(`result.${r}`)}
				</span>
			))}
		</span>
	);
}
