"use client";

import { useTranslations } from "next-intl";

import type { FormMatch, FormResult } from "~/server/game/standings";

const COLOR: Record<FormResult, string> = {
	W: "bg-green-600",
	D: "bg-yellow-500",
	L: "bg-red-600",
};

/**
 * Flashscore form: grey "?" for the next match, then the latest results, newest first. The tooltip
 * names both clubs (home first) and the score.
 */
export function FormStrip({
	form,
	formMatches,
	next,
	nextMatch,
}: {
	form: FormResult[];
	formMatches: FormMatch[];
	next: boolean;
	nextMatch: { home: string; away: string } | null;
}) {
	const t = useTranslations("common.table");
	const box =
		"inline-flex h-5 w-5 items-center justify-center rounded-sm text-[11px] font-bold text-white";
	return (
		<span className="inline-flex gap-0.5">
			{next ? (
				<span
					className={`${box} bg-gray-500`}
					title={
						nextMatch
							? t("nextMatchVs", { home: nextMatch.home, away: nextMatch.away })
							: t("nextMatch")
					}
				>
					?
				</span>
			) : null}
			{form.map((r, i) => {
				const m = formMatches[i];
				return (
					<span
						className={`${box} ${COLOR[r]}`}
						// biome-ignore lint/suspicious/noArrayIndexKey: fixed-order list, no reordering
						key={i}
						title={
							m
								? t("formMatch", {
										result: t(`resultName.${r}`),
										home: m.home,
										away: m.away,
										homeGoals: m.homeGoals,
										awayGoals: m.awayGoals,
									})
								: t(`resultName.${r}`)
						}
					>
						{t(`result.${r}`)}
					</span>
				);
			})}
		</span>
	);
}
