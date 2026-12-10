// Coach ranking table in the flashscore layout, shared by the round screen (the user's
// neighbourhood) and the ranking screen. No state: renders on the server.

import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";

import {
	flagEmoji,
	nationalityCode,
	nationalityLabel,
} from "~/i18n/nationality";
import type { RankingRow } from "~/server/game/ranking";
import { ClubBadge } from "./club-badge";
import {
	deltaClass,
	deltaFormat,
	effectClass,
	effectFormat,
	roundPoints,
} from "./points-format";

/** Tiers of the career world in the order of the ranking tabs. */
// "0" = coaches without a club.
export const TIER_KEYS = ["1", "2", "3", "4", "5", "0"] as const;
type TierKey = (typeof TIER_KEYS)[number];

/** The message key of a tier (`ranking.tier.<key>`); null for anything else. */
export function tierKeyOf(tier: number | string): TierKey | null {
	return TIER_KEYS.find((k) => k === String(tier)) ?? null;
}

const left = "px-1.5 py-1 text-left";
const right = "px-1.5 py-1 text-right tabular-nums";
const headLeft = `${left} font-semibold`;
const headRight = "px-1.5 py-1 text-right font-semibold";

/** Places gained (green) or lost (red) since before the last step. */
export function RankChange({ change }: { change: number }) {
	const t = useTranslations("ranking");
	if (change > 0) {
		return <span className="text-success">{t("up", { places: change })}</span>;
	}
	if (change < 0) {
		return (
			<span className="text-danger">{t("down", { places: -change })}</span>
		);
	}
	return <span className="text-muted-foreground">{t("noChange")}</span>;
}

export function CoachRankingTable({
	gameId,
	rows,
	seasonColumn = false,
	tierColumn = false,
}: {
	gameId: number;
	rows: RankingRow[];
	/** Points of the current season. */
	seasonColumn?: boolean;
	tierColumn?: boolean;
}) {
	const t = useTranslations("ranking");
	const format = useFormatter();
	const locale = useLocale();
	const tn = useTranslations("player.nation");
	const subregionNames = {
		"GB-ENG": tn("GB-ENG"),
		"GB-SCT": tn("GB-SCT"),
		"GB-WLS": tn("GB-WLS"),
		"GB-NIR": tn("GB-NIR"),
	};
	const points = (x: number) =>
		format.number(roundPoints(x), { maximumFractionDigits: 1 });

	return (
		<div className="overflow-x-auto">
			<table className="w-full text-sm">
				<thead className="text-muted-foreground">
					<tr>
						<th className={headLeft}>{t("col.rank")}</th>
						<th className={headLeft}>{t("col.change")}</th>
						<th className={headLeft}>{t("col.coach")}</th>
						<th className={headRight}>{t("col.age")}</th>
						<th className={headLeft}>{t("col.club")}</th>
						{tierColumn ? <th className={headLeft}>{t("col.tier")}</th> : null}
						<th className={headRight}>{t("col.lastMatch")}</th>
						{seasonColumn ? (
							<th className={headRight}>{t("col.season")}</th>
						) : null}
						<th className={headRight}>{t("col.points")}</th>
						<th className={headRight} title={t("coachEffectHint")}>
							{t("col.coachEffect")}
						</th>
					</tr>
				</thead>
				<tbody>
					{rows.map((r) => {
						const tier = tierKeyOf(r.tier);
						const code = nationalityCode(r.nationality);
						const flag = flagEmoji(code);
						return (
							<tr
								className={
									r.isHuman
										? "bg-highlight font-bold"
										: "border-border border-t"
								}
								key={r.coachId}
							>
								<td className={`${left} tabular-nums`}>{r.rank}.</td>
								<td className={`${left} whitespace-nowrap tabular-nums`}>
									<RankChange change={r.rankChange} />
								</td>
								<td className={left}>
									{flag ? (
										<span
											className="mr-1"
											title={
												nationalityLabel(code, locale, subregionNames) ??
												r.nationality ??
												undefined
											}
										>
											{flag}
										</span>
									) : null}
									<Link
										className="hover:underline"
										href={`/game/${gameId}/trener/${r.coachId}`}
									>
										{r.name || t("unnamedCoach")}
									</Link>
								</td>
								<td className={right}>{r.age ?? "—"}</td>
								<td className={left}>
									{r.clubId === null ? (
										<span className="text-muted-foreground">{t("noClub")}</span>
									) : (
										<span className="flex items-center gap-2">
											<ClubBadge
												clubId={r.clubId}
												code={r.clubCode}
												logoUrl={r.clubLogoUrl}
												name={r.clubName ?? ""}
											/>
											<Link
												className="truncate hover:underline"
												href={`/game/${gameId}/klub/${r.clubId}`}
											>
												{r.clubName}
											</Link>
										</span>
									)}
								</td>
								{tierColumn ? (
									<td className={`${left} whitespace-nowrap`}>
										{r.clubId === null
											? "–"
											: tier
												? t(`tier.${tier}`)
												: r.tier}
									</td>
								) : null}
								<td className={right}>
									{r.lastDelta === null ? (
										t("noChange")
									) : (
										<span className={deltaClass(r.lastDelta)}>
											{format.number(r.lastDelta, deltaFormat(r.lastDelta))}
										</span>
									)}
								</td>
								{seasonColumn ? (
									<td className={right}>{points(r.seasonPoints)}</td>
								) : null}
								<td className={`${right} font-bold`}>{points(r.points)}</td>
								<td className={right}>
									<span className={effectClass(r.coachEffect)}>
										{format.number(r.coachEffect, effectFormat)}
									</span>
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}
