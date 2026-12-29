"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { Pagination } from "~/components/ui/pagination";
import { SortHeader } from "~/components/ui/sort-header";
import { useFitPageSize } from "~/components/ui/use-fit-page-size";
import { useTable } from "~/components/ui/use-table";
import type { RouterOutputs } from "~/trpc/react";

type AllTimeRows = RouterOutputs["game"]["history"]["allTime"][number]["rows"];
type Row = AllTimeRows[number] & {
	position: number;
};
type SortKey =
	| "position"
	| "club"
	| "seasons"
	| "titles"
	| "played"
	| "won"
	| "drawn"
	| "lost"
	| "goals"
	| "goalDiff"
	| "points";

const ACCESSORS: Record<SortKey, (r: Row) => number | string | null> = {
	position: (r) => r.position,
	club: (r) => r.name,
	seasons: (r) => r.seasons,
	titles: (r) => r.titles,
	played: (r) => r.played,
	won: (r) => r.won,
	drawn: (r) => r.drawn,
	lost: (r) => r.lost,
	goals: (r) => r.goalsFor,
	goalDiff: (r) => r.goalDiff,
	points: (r) => r.points,
};

const left = "py-1 pr-2";
const right = "py-1 pr-2 text-right";

export function AllTimeTable({
	gameId,
	rows,
	userClubId,
}: {
	gameId: number;
	rows: AllTimeRows;
	userClubId: number;
}) {
	const t = useTranslations("history");
	const tc = useTranslations("common");
	const hint = useTranslations("columnHint");
	const numbered: Row[] = rows.map((r, i) => ({ ...r, position: i + 1 }));
	const fit = useFitPageSize();
	const table = useTable(numbered, {
		accessors: ACCESSORS,
		isFocus: (r) => r.clubId === userClubId,
		pageSize: fit.pageSize,
	});
	const hints: Partial<Record<SortKey, string>> = {
		seasons: hint("seasonsPlayed"),
		titles: hint("titles"),
		played: hint("played"),
		won: hint("won"),
		drawn: hint("drawn"),
		lost: hint("lost"),
		goals: hint("goals"),
		goalDiff: hint("goalDiff"),
		points: hint("tablePoints"),
	};
	const head = (key: SortKey, label: string, cls: string, align?: "right") => (
		<SortHeader
			align={align}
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
		<>
			<div className="overflow-x-auto">
				<table className="w-full text-left text-sm" ref={fit.ref}>
					<thead className="text-muted-foreground">
						<tr>
							{head("position", tc("table.position"), left)}
							{head("club", tc("table.club"), left)}
							{head("seasons", t("seasons"), right, "right")}
							{head("titles", t("titles"), right, "right")}
							{head("played", tc("table.played"), right, "right")}
							{head("won", tc("table.won"), right, "right")}
							{head("drawn", tc("table.drawn"), right, "right")}
							{head("lost", tc("table.lost"), right, "right")}
							{head("goals", tc("table.goals"), right, "right")}
							{head("goalDiff", tc("table.goalDiff"), right, "right")}
							{head("points", tc("table.points"), "py-1 text-right", "right")}
						</tr>
					</thead>
					<tbody>
						{table.rows.map((r) => (
							<tr
								className={
									r.clubId === userClubId
										? "bg-highlight font-bold"
										: "border-border border-t"
								}
								key={r.clubId}
							>
								<td className="py-1 pr-2">{r.position}</td>
								<td className="py-1 pr-2">
									<Link
										className="hover:underline"
										href={`/game/${gameId}/klub/${r.clubId}`}
									>
										{r.name}
									</Link>
								</td>
								<td className="py-1 pr-2 text-right">{r.seasons}</td>
								<td className="py-1 pr-2 text-right">{r.titles}</td>
								<td className="py-1 pr-2 text-right">{r.played}</td>
								<td className="py-1 pr-2 text-right">{r.won}</td>
								<td className="py-1 pr-2 text-right">{r.drawn}</td>
								<td className="py-1 pr-2 text-right">{r.lost}</td>
								<td className="py-1 pr-2 text-right">
									{r.goalsFor}:{r.goalsAgainst}
								</td>
								<td className="py-1 pr-2 text-right">{r.goalDiff}</td>
								<td className="py-1 text-right font-bold">{r.points}</td>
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
