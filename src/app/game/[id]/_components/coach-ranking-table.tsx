"use client";

// Coach ranking table in the flashscore layout, shared by the round screen (the user's
// neighbourhood) and the ranking screen. Sortable by every column; paged on the ranking screen.

import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { NationFlag } from "~/components/ui/nation-flag";
import { Pagination } from "~/components/ui/pagination";
import { SortHeader } from "~/components/ui/sort-header";
import { useFitPageSize } from "~/components/ui/use-fit-page-size";
import { useTable } from "~/components/ui/use-table";
import { hasFlag, nationalityCode, nationalityLabel } from "~/i18n/nationality";
import type { RankingRow } from "~/server/game/ranking";
import { ClubBadge } from "./club-badge";
import {
	deltaClass,
	deltaFormat,
	effectClass,
	effectFormat,
	roundPoints,
} from "./points-format";
import { useTierName } from "./tier-name";

type SortKey =
	| "rank"
	| "change"
	| "coach"
	| "age"
	| "club"
	| "tier"
	| "lastMatch"
	| "season"
	| "points"
	| "effect";

const ACCESSORS: Record<SortKey, (r: RankingRow) => number | string | null> = {
	rank: (r) => r.rank,
	change: (r) => r.rankChange,
	coach: (r) => r.name,
	age: (r) => r.age,
	club: (r) => r.clubName,
	tier: (r) => (r.clubId === null ? null : r.tier),
	lastMatch: (r) => r.lastDelta,
	season: (r) => r.seasonPoints,
	points: (r) => r.points,
	effect: (r) => r.coachEffect,
};

const isHuman = (r: RankingRow) => r.isHuman;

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
	paged = false,
}: {
	gameId: number;
	rows: RankingRow[];
	/** Points of the current season. */
	seasonColumn?: boolean;
	tierColumn?: boolean;
	/** Pages that fit the screen, opening on the user's coach. */
	paged?: boolean;
}) {
	const fit = useFitPageSize();
	const table = useTable(rows, {
		accessors: ACCESSORS,
		isFocus: isHuman,
		pageSize: paged ? fit.pageSize : undefined,
	});
	const t = useTranslations("ranking");
	const hint = useTranslations("columnHint");
	const format = useFormatter();
	const locale = useLocale();
	const tn = useTranslations("player.nation");
	const subregionNames = {
		"GB-ENG": tn("GB-ENG"),
		"GB-SCT": tn("GB-SCT"),
		"GB-WLS": tn("GB-WLS"),
		"GB-NIR": tn("GB-NIR"),
	};
	const tierName = useTierName();
	const points = (x: number) =>
		format.number(roundPoints(x), { maximumFractionDigits: 1 });

	return (
		<>
			<div className="overflow-x-auto">
				<table className="w-full text-sm" ref={fit.ref}>
					<thead className="text-muted-foreground">
						<tr>
							<SortHeader
								align="left"
								className={headLeft}
								onSort={table.onSort}
								sort={table.sort}
								sortKey="rank"
							>
								{t("col.rank")}
							</SortHeader>
							<SortHeader
								align="left"
								className={headLeft}
								hint={hint("rankChange")}
								onSort={table.onSort}
								sort={table.sort}
								sortKey="change"
							>
								{t("col.change")}
							</SortHeader>
							<SortHeader
								align="left"
								className={headLeft}
								onSort={table.onSort}
								sort={table.sort}
								sortKey="coach"
							>
								{t("col.coach")}
							</SortHeader>
							<SortHeader
								align="right"
								className={headRight}
								onSort={table.onSort}
								sort={table.sort}
								sortKey="age"
							>
								{t("col.age")}
							</SortHeader>
							<SortHeader
								align="left"
								className={headLeft}
								onSort={table.onSort}
								sort={table.sort}
								sortKey="club"
							>
								{t("col.club")}
							</SortHeader>
							{tierColumn ? (
								<SortHeader
									align="left"
									className={headLeft}
									hint={hint("tier")}
									onSort={table.onSort}
									sort={table.sort}
									sortKey="tier"
								>
									{t("col.tier")}
								</SortHeader>
							) : null}
							<SortHeader
								align="right"
								className={headRight}
								hint={hint("lastMatch")}
								onSort={table.onSort}
								sort={table.sort}
								sortKey="lastMatch"
							>
								{t("col.lastMatch")}
							</SortHeader>
							{seasonColumn ? (
								<SortHeader
									align="right"
									className={headRight}
									hint={hint("seasonPoints")}
									onSort={table.onSort}
									sort={table.sort}
									sortKey="season"
								>
									{t("col.season")}
								</SortHeader>
							) : null}
							<SortHeader
								align="right"
								className={headRight}
								hint={hint("coachPoints")}
								onSort={table.onSort}
								sort={table.sort}
								sortKey="points"
							>
								{t("col.points")}
							</SortHeader>
							<SortHeader
								align="right"
								className={headRight}
								hint={t("coachEffectHint")}
								onSort={table.onSort}
								sort={table.sort}
								sortKey="effect"
							>
								{t("col.coachEffect")}
							</SortHeader>
						</tr>
					</thead>
					<tbody>
						{table.rows.map((r) => {
							const code = nationalityCode(r.nationality);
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
									<td className={`${left} whitespace-nowrap`}>
										{hasFlag(code) ? (
											<span
												className="mr-1"
												title={
													nationalityLabel(code, locale, subregionNames) ??
													r.nationality ??
													undefined
												}
											>
												<NationFlag code={code} />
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
											<span className="text-muted-foreground">
												{t("noClub")}
											</span>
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
											{r.clubId === null ? "–" : tierName(r.tier)}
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
			<Pagination
				onPage={table.setPage}
				page={table.page}
				pages={table.pages}
			/>
		</>
	);
}
