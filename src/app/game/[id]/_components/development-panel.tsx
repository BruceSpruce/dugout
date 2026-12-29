// Development of the user's squad in one season (S-07): overall before -> after, rating and the
// biggest attribute changes. No state: renders on the server; nothing when there are no rows.

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { HintTh } from "~/components/ui/hint";

import type { Position } from "~/engine/attributes";
import { POSITION_IDS } from "~/i18n/labels";
import type { DevelopmentRow } from "~/server/game/development";
import { ratingClass } from "./rating";

const isPosition = (x: string): x is Position =>
	(POSITION_IDS as readonly string[]).includes(x);

const left = "px-1.5 py-1 text-left";
const right = "px-1.5 py-1 text-right tabular-nums";
const headLeft = `${left} font-semibold`;
const headRight = "px-1.5 py-1 text-right font-semibold";

export function DevelopmentPanel({
	rows,
	seasonNo,
	gameId,
}: {
	rows: DevelopmentRow[];
	seasonNo: number;
	gameId?: number;
}) {
	const t = useTranslations("development");
	const tl = useTranslations("labels");
	const ta = useTranslations("attributes");
	const hint = useTranslations("columnHint");
	const format = useFormatter();
	if (rows.length === 0) return null;
	const one = { minimumFractionDigits: 1, maximumFractionDigits: 1 } as const;
	const signed = { ...one, signDisplay: "exceptZero" } as const;

	return (
		<section className="w-full max-w-3xl">
			<h2 className="mb-2 text-xl font-bold">
				{t("title", { season: seasonNo })}
			</h2>
			<div className="overflow-x-auto">
				<table className="w-full text-sm">
					<thead className="text-muted-foreground">
						<tr>
							<th className={headLeft}>{t("name")}</th>
							<th className={headLeft}>{t("position")}</th>
							<th className={headRight}>{t("age")}</th>
							<HintTh className={headRight} hint={hint("avgRating")}>
								{t("rating")}
							</HintTh>
							<HintTh className={headRight} hint={hint("ratedApps")}>
								{t("apps")}
							</HintTh>
							<HintTh className={headRight} hint={hint("overallSeason")}>
								{t("overall")}
							</HintTh>
							<HintTh className={headLeft} hint={hint("changes")}>
								{t("changes")}
							</HintTh>
						</tr>
					</thead>
					<tbody>
						{rows.map((r) => {
							const change = Math.round(
								(r.overallAfter - r.overallBefore) * 10,
							);
							return (
								<tr className="border-border border-t" key={r.playerId}>
									<td className={left}>
										{gameId === undefined ? (
											r.name
										) : (
											<Link
												className="hover:underline"
												href={`/game/${gameId}/pilkarz/${r.playerId}`}
											>
												{r.name}
											</Link>
										)}
									</td>
									<td className={left}>
										{isPosition(r.position) ? tl(`position.${r.position}`) : ""}
									</td>
									<td className={right}>{r.age ?? ""}</td>
									<td className={right}>
										{r.avgRating === null ? (
											t("noRating")
										) : (
											<span
												className={`text-surface rounded px-1.5 py-0.5 font-bold ${ratingClass(r.avgRating, false)}`}
											>
												{format.number(r.avgRating, one)}
											</span>
										)}
									</td>
									<td className={right}>{r.ratedApps}</td>
									<td className={right}>
										{format.number(r.overallBefore, one)} →{" "}
										<span
											className={
												change > 0
													? "text-success"
													: change < 0
														? "text-danger"
														: "text-muted-foreground"
											}
										>
											{format.number(r.overallAfter, one)}
										</span>{" "}
										<span
											className={
												change > 0
													? "text-success"
													: change < 0
														? "text-danger"
														: "text-muted-foreground"
											}
										>
											({format.number(change / 10, signed)})
										</span>
									</td>
									<td className={left}>
										{r.topDeltas
											.map(
												(d) => `${ta(d.id)} ${format.number(d.delta, signed)}`,
											)
											.join(", ")}
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
		</section>
	);
}
