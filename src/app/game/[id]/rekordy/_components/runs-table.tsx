"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { SortHeader } from "~/components/ui/sort-header";
import { useTable } from "~/components/ui/use-table";
import { CUP_RULES } from "~/engine/cups";
import { cupKeyOf, cupStageKey, leagueShortKeyOf } from "~/i18n/labels";
import type { RouterOutputs } from "~/trpc/react";

type Run = RouterOutputs["game"]["records"]["runs"][number];
type SortKey = "tier" | "stage" | "club" | "season" | "coach" | "times";

const ACCESSORS: Record<SortKey, (r: Run) => number | string | null> = {
	tier: (r) => r.tier,
	stage: (r) => r.stage,
	club: (r) => r.club.name,
	season: (r) => r.seasonNo,
	coach: (r) => r.coach?.name ?? null,
	times: (r) => r.times,
};

const cell = "py-1 pr-2";

function CupRunsTable({
	gameId,
	cup,
	rows,
}: {
	gameId: number;
	cup: Run["cup"];
	rows: readonly Run[];
}) {
	const t = useTranslations("records");
	const tl = useTranslations("career.league");
	const tls = useTranslations("career.leagueShort");
	const tcup = useTranslations("round.cup");
	const hint = useTranslations("columnHint");
	const table = useTable(rows, { accessors: ACCESSORS });
	const hints: Partial<Record<SortKey, string>> = {
		tier: hint("runTier"),
		stage: hint("stage"),
		season: hint("runSeason"),
		times: hint("times"),
	};
	const head = (key: SortKey, label: string, cls = cell) => (
		<SortHeader
			className={cls}
			hint={hints[key]}
			onSort={table.onSort}
			sort={table.sort}
			sortKey={key}
		>
			{label}
		</SortHeader>
	);

	return (
		<div className="overflow-x-auto">
			<h3 className="mb-1 font-bold">{tl(cupKeyOf(cup))}</h3>
			<table className="w-full text-left text-sm">
				<thead className="text-muted-foreground">
					<tr>
						{head("tier", t("tier"))}
						{head("stage", t("stage"))}
						{head("club", t("club"))}
						{head("season", t("season"))}
						{head("coach", t("coach"))}
						{head("times", t("timesHeader"), "py-1")}
					</tr>
				</thead>
				<tbody>
					{table.rows.map((r) => {
						const short = leagueShortKeyOf(r.leagueApiId);
						return (
							<tr
								className={
									r.mine ? "bg-highlight font-bold" : "border-border border-t"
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
										: tcup(cupStageKey(r.cup, r.stage))}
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
								<td className="py-1">
									{r.times > 1 ? t("times", { count: r.times }) : ""}
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}

/** The furthest run per league tier, one sortable table per cup. */
export function RunsTable({
	gameId,
	rows,
}: {
	gameId: number;
	rows: readonly Run[];
}) {
	const cups = [...new Set(rows.map((r) => r.cup))];
	return (
		<div className="flex flex-col gap-6">
			{cups.map((cup) => (
				<CupRunsTable
					cup={cup}
					gameId={gameId}
					key={cup}
					rows={rows.filter((r) => r.cup === cup)}
				/>
			))}
		</div>
	);
}
