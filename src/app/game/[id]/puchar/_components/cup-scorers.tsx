"use client";

// The cup's top scorers: sortable and paged, the user's club row highlighted and its page opened.

import Link from "next/link";
import { useTranslations } from "next-intl";

import { Pagination } from "~/components/ui/pagination";
import { SortHeader } from "~/components/ui/sort-header";
import { useFitPageSize } from "~/components/ui/use-fit-page-size";
import { useTable } from "~/components/ui/use-table";
import type { CupScreenScorer } from "~/server/game/cup-screen";

type Key = "rank" | "player" | "club" | "goals";

const ACCESSORS = {
	rank: (r) => r.rank,
	player: (r) => r.name,
	club: (r) => r.clubName,
	goals: (r) => r.goals,
} satisfies Record<Key, (r: CupScreenScorer) => number | string>;

export function CupScorers({
	gameId,
	rows,
	userClubId,
}: {
	gameId: number;
	rows: CupScreenScorer[];
	userClubId: number;
}) {
	const t = useTranslations("common.table");
	const fit = useFitPageSize();
	const table = useTable(rows, {
		accessors: ACCESSORS,
		isFocus: (r) => r.clubId === userClubId,
		pageSize: fit.pageSize,
	});
	if (rows.length === 0) {
		return <p className="text-muted-foreground">{t("noScorers")}</p>;
	}
	const th = (left: boolean) =>
		left
			? "px-1.5 py-1 text-left font-semibold"
			: "px-1.5 py-1 text-right font-semibold";
	const head = (key: Key, label: string, left: boolean) => (
		<SortHeader
			align={left ? "left" : "right"}
			className={th(left)}
			onSort={table.onSort}
			sort={table.sort}
			sortKey={key}
		>
			{label}
		</SortHeader>
	);
	return (
		<div className="flex flex-col gap-2">
			<table className="w-full text-sm" ref={fit.ref}>
				<thead className="text-muted-foreground">
					<tr>
						{head("rank", t("position"), true)}
						{head("player", t("player"), true)}
						{head("club", t("club"), true)}
						{head("goals", t("goalsScored"), false)}
					</tr>
				</thead>
				<tbody>
					{table.rows.map((s) => (
						<tr
							className={`border-border border-t ${s.clubId === userClubId ? "bg-highlight" : ""}`}
							key={s.playerId}
						>
							<td className="px-1.5 py-1">{s.rank}.</td>
							<td className="px-1.5 py-1">
								<Link
									className="hover:underline"
									href={`/game/${gameId}/pilkarz/${s.playerId}`}
								>
									{s.name}
								</Link>
							</td>
							<td className="px-1.5 py-1">
								<Link
									className="hover:underline"
									href={`/game/${gameId}/klub/${s.clubId}`}
								>
									{s.clubName}
								</Link>
							</td>
							<td className="px-1.5 py-1 text-right font-bold tabular-nums">
								{s.goals}
							</td>
						</tr>
					))}
				</tbody>
			</table>
			<Pagination
				onPage={table.setPage}
				page={table.page}
				pages={table.pages}
			/>
		</div>
	);
}
