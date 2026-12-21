import Link from "next/link";
import { useTranslations } from "next-intl";

import { CUP_RULES } from "~/engine/cups";
import { cupKeyOf, cupRoundKey, leagueShortKeyOf } from "~/i18n/labels";
import type { RouterOutputs } from "~/trpc/react";

type Run = RouterOutputs["game"]["records"]["runs"][number];

const cell = "py-1 pr-2";

/** The furthest run per league tier, grouped per cup. */
export function RunsTable({
	gameId,
	rows,
}: {
	gameId: number;
	rows: readonly Run[];
}) {
	const t = useTranslations("records");
	const tl = useTranslations("career.league");
	const tls = useTranslations("career.leagueShort");
	const tcup = useTranslations("round.cup");
	const cups = [...new Set(rows.map((r) => r.cup))];

	return (
		<div className="flex flex-col gap-6">
			{cups.map((cup) => (
				<div className="overflow-x-auto" key={cup}>
					<h3 className="mb-1 font-bold">{tl(cupKeyOf(cup))}</h3>
					<table className="w-full text-left text-sm">
						<thead className="text-muted-foreground">
							<tr>
								<th className={cell}>{t("tier")}</th>
								<th className={cell}>{t("stage")}</th>
								<th className={cell}>{t("club")}</th>
								<th className={cell}>{t("season")}</th>
								<th className={cell}>{t("coach")}</th>
								<th className="py-1 text-right">&nbsp;</th>
							</tr>
						</thead>
						<tbody>
							{rows
								.filter((r) => r.cup === cup)
								.map((r) => {
									const short = leagueShortKeyOf(r.leagueApiId);
									return (
										<tr
											className={
												r.mine
													? "bg-highlight font-bold"
													: "border-border border-t"
											}
											key={`${r.cup}-${r.tier}`}
										>
											<td className={cell}>
												{r.tier}
												{short ? ` (${tls(short)})` : ""}
											</td>
											<td className={cell}>
												{r.stage > CUP_RULES[r.cup].rounds
													? t("winner")
													: tcup(cupRoundKey(r.cup, r.stage))}
											</td>
											<td className={cell}>
												<Link
													className="text-link hover:underline"
													href={`/game/${gameId}/klub/${r.club.clubId}`}
												>
													{r.club.name}
												</Link>
											</td>
											<td className={cell}>{r.seasonNo}</td>
											<td className={cell}>
												{r.coach ? (
													<Link
														className="text-link hover:underline"
														href={`/game/${gameId}/trener/${r.coach.coachId}`}
													>
														{r.coach.name}
													</Link>
												) : (
													"–"
												)}
											</td>
											<td className="py-1 text-right">
												{t("times", { count: r.times })}
											</td>
										</tr>
									);
								})}
						</tbody>
					</table>
				</div>
			))}
		</div>
	);
}
