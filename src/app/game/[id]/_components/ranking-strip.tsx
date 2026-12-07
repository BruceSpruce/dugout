// The user's line of the coach ranking on the round screen: last match, total points and place.

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";

import type { RankingSummary } from "~/server/game/ranking";
import { RankChange } from "./coach-ranking-table";
import { deltaClass, deltaFormat, roundPoints } from "./points-format";

export function RankingStrip({
	gameId,
	ranking,
}: {
	gameId: number;
	ranking: RankingSummary;
}) {
	const t = useTranslations("ranking.strip");
	const format = useFormatter();
	const { me, total, lastMatch } = ranking;

	return (
		<p className="border-border bg-surface flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-4 py-3 font-semibold tabular-nums">
			{lastMatch ? (
				<>
					<span>
						{t.rich("lastMatch", {
							delta: format.number(
								lastMatch.delta,
								deltaFormat(lastMatch.delta),
							),
							value: (chunks) => (
								<span className={deltaClass(lastMatch.delta)}>{chunks}</span>
							),
						})}
					</span>
					<span aria-hidden className="text-muted-foreground">
						·
					</span>
				</>
			) : null}
			<span>
				{t("total", {
					points: format.number(roundPoints(me.points), {
						maximumFractionDigits: 1,
					}),
				})}
			</span>
			<span aria-hidden className="text-muted-foreground">
				·
			</span>
			<span>
				<Link
					className="hover:underline"
					href={`/game/${gameId}/trener/${me.coachId}`}
				>
					{t("place", { rank: me.rank, total })}
				</Link>
				{me.rankChange !== 0 ? (
					<>
						{" ("}
						<RankChange change={me.rankChange} />)
					</>
				) : null}
			</span>
		</p>
	);
}
