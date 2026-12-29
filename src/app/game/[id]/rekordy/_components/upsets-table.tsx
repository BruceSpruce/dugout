"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { Pagination } from "~/components/ui/pagination";
import { SortHeader } from "~/components/ui/sort-header";
import { useTable } from "~/components/ui/use-table";
import { cupKeyOf, cupStageKey, leagueShortKeyOf } from "~/i18n/labels";
import type { RouterOutputs } from "~/trpc/react";

type Row = RouterOutputs["game"]["records"]["upsets"][number];
type SortKey =
	| "season"
	| "cup"
	| "round"
	| "winner"
	| "score"
	| "loser"
	| "tierGap"
	| "coach";

const ACCESSORS: Record<SortKey, (r: Row) => number | string | null> = {
	season: (r) => r.seasonNo,
	cup: (r) => r.cup,
	round: (r) => r.round,
	winner: (r) => r.winner.name,
	score: (r) => r.score.winner - r.score.loser,
	loser: (r) => r.loser.name,
	tierGap: (r) => r.tierGap,
	coach: (r) => r.winner.coach?.name ?? null,
};

const left = "py-1 pr-2";

export function UpsetsTable({
	gameId,
	rows,
}: {
	gameId: number;
	rows: readonly Row[];
}) {
	const t = useTranslations("records");
	const tl = useTranslations("career.league");
	const tls = useTranslations("career.leagueShort");
	const tcup = useTranslations("round.cup");
	const hint = useTranslations("columnHint");
	const table = useTable(rows, {
		accessors: ACCESSORS,
		isFocus: (r) => r.mine,
		pageSize: 10,
	});
	const hints: Partial<Record<SortKey, string>> = {
		tierGap: hint("tierGap"),
		coach: hint("upsetCoach"),
	};
	const head = (key: SortKey, label: string, cls = left) => (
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
	const club = (side: Row["winner"]) => {
		const short = leagueShortKeyOf(side.leagueApiId);
		return (
			<>
				<Link
					className="text-link hover:underline"
					href={`/game/${gameId}/klub/${side.clubId}`}
				>
					{side.name}
				</Link>
				{short ? (
					<span className="text-muted-foreground font-normal">
						{" "}
						({tls(short)})
					</span>
				) : null}
			</>
		);
	};

	return (
		<>
			<div className="overflow-x-auto">
				<table className="w-full text-left text-sm">
					<thead className="text-muted-foreground">
						<tr>
							{head("season", t("season"))}
							{head("cup", t("cup"))}
							{head("round", t("round"))}
							{head("winner", t("winnerClub"))}
							{head("score", t("score"))}
							{head("loser", t("loser"))}
							{head("tierGap", t("tierGap"))}
							{head("coach", t("coach"), "py-1")}
						</tr>
					</thead>
					<tbody>
						{table.rows.map((r) => (
							<tr
								className={
									r.mine ? "bg-highlight font-bold" : "border-border border-t"
								}
								key={r.fixtureId}
							>
								<td className={left}>{r.seasonNo}</td>
								<td className={left}>{tl(cupKeyOf(r.cup))}</td>
								<td className={left}>{tcup(cupStageKey(r.cup, r.round))}</td>
								<td className={left}>{club(r.winner)}</td>
								<td className={left}>
									{r.score.winner}–{r.score.loser}
									{r.twoLegs ? ` ${t("onAggregate")}` : ""}
									{r.extraTime ? ` ${t("aet")}` : ""}
									{r.penalties
										? ` (${t("pens", {
												winner: r.penalties.winner,
												loser: r.penalties.loser,
											})})`
										: ""}
								</td>
								<td className={left}>{club(r.loser)}</td>
								<td className={left}>{r.tierGap}</td>
								<td className="py-1">
									{r.winner.coach ? (
										<Link
											className="text-link hover:underline"
											href={`/game/${gameId}/trener/${r.winner.coach.coachId}`}
										>
											{r.winner.coach.name}
										</Link>
									) : (
										"–"
									)}
								</td>
							</tr>
						))}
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
