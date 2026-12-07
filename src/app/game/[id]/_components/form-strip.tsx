"use client";

import { useTranslations } from "next-intl";

import type { FormMatch, FormResult } from "~/server/game/standings";

const COLOR: Record<FormResult, string> = {
	W: "bg-success",
	D: "bg-card-yellow",
	L: "bg-danger",
};

/**
 * Flashscore form: grey "?" for the next match, then the latest results, newest first. The tooltip
 * names both clubs (home first) and the score; with `onFrame`, pointing at (or focusing) a box
 * reports both clubs of that match, so the table can frame their rows.
 */
export function FormStrip({
	form,
	formMatches,
	next,
	nextMatch,
	onFrame,
}: {
	form: FormResult[];
	formMatches: FormMatch[];
	next: boolean;
	nextMatch: {
		home: string;
		away: string;
		homeClubId: number;
		awayClubId: number;
	} | null;
	onFrame?: (clubIds: readonly number[] | null) => void;
}) {
	const t = useTranslations("common.table");
	const box =
		"inline-flex h-5 w-5 items-center justify-center rounded-sm text-2xs font-bold text-surface";
	/** Hover and focus handlers of one box: frames both clubs of the match, clears on leave. */
	const frameOf = (
		m: { homeClubId: number; awayClubId: number } | null | undefined,
	) =>
		onFrame && m
			? {
					tabIndex: 0,
					onMouseEnter: () => onFrame([m.homeClubId, m.awayClubId]),
					onMouseLeave: () => onFrame(null),
					onFocus: () => onFrame([m.homeClubId, m.awayClubId]),
					onBlur: () => onFrame(null),
				}
			: {};
	return (
		<span className="inline-flex gap-0.5">
			{next ? (
				<span
					{...frameOf(nextMatch)}
					className={`${box} bg-rating-none`}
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
						{...frameOf(m)}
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
