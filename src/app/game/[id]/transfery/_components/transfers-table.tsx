"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Pagination } from "~/components/ui/pagination";
import { SortHeader } from "~/components/ui/sort-header";
import { useTable } from "~/components/ui/use-table";
import type { TransferRow } from "~/server/game/transfer-history";

export type TransferColumn =
	| "player"
	| "position"
	| "age"
	| "overall"
	/** The window within the season (lists of one season). */
	| "window"
	/** Season and window. */
	| "season"
	| "from"
	| "to"
	| "price"
	| "income";

const POSITION_RANK: Record<TransferRow["position"], number> = {
	Goalkeeper: 0,
	Defender: 1,
	Midfielder: 2,
	Attacker: 3,
};

/** Amounts run from hundredths of a point (the pool) to thousands: fewer decimals for larger ones. */
const amountFormat = (v: number) => ({
	maximumFractionDigits: v >= 10 ? 1 : v >= 1 ? 2 : 3,
});

const windowRank = (r: TransferRow) =>
	r.seasonNo * 2 + (r.window === "winter" ? 1 : 0);

const ACCESSORS: Record<
	TransferColumn,
	(r: TransferRow) => number | string | null
> = {
	player: (r) => r.playerName,
	position: (r) => POSITION_RANK[r.position],
	age: (r) => r.age,
	overall: (r) => r.overall,
	window: windowRank,
	season: windowRank,
	from: (r) => r.fromClubName,
	to: (r) => r.toClubName,
	price: (r) => r.price,
	income: (r) => r.income,
};

const RIGHT: ReadonlySet<TransferColumn> = new Set([
	"age",
	"overall",
	"price",
	"income",
]);

/** A sortable, paged list of transfers with the chosen columns; keeps the order of `rows` until a sort. */
export function TransfersTable({
	gameId,
	rows,
	columns,
}: {
	gameId: number;
	rows: readonly TransferRow[];
	columns: readonly TransferColumn[];
}) {
	const t = useTranslations("transfers");
	const tpos = useTranslations("labels.position");
	const tr = useTranslations("ranking.tier");
	const format = useFormatter();
	const table = useTable(rows, { accessors: ACCESSORS, pageSize: 10 });

	const club = (clubId: number, name: string, tier: number) => (
		<>
			<Link className="hover:underline" href={`/game/${gameId}/klub/${clubId}`}>
				{name}
			</Link>
			<span className="text-muted-foreground block text-xs">
				{tr(String(tier) as "1")}
			</span>
		</>
	);
	const cell = (column: TransferColumn, r: TransferRow): ReactNode => {
		switch (column) {
			case "player":
				return (
					<Link
						className="font-semibold hover:underline"
						href={`/game/${gameId}/pilkarz/${r.playerId}`}
					>
						{r.playerName}
					</Link>
				);
			case "position":
				return tpos(r.position);
			case "age":
				return r.age ?? "—";
			case "overall":
				return format.number(r.overall, {
					minimumFractionDigits: 1,
					maximumFractionDigits: 1,
				});
			case "window":
				return t(`window.${r.window}`);
			case "season":
				return t(`title.${r.window}`, { season: r.seasonNo });
			case "from":
				return club(r.fromClubId, r.fromClubName, r.fromTier);
			case "to":
				return club(r.toClubId, r.toClubName, r.toTier);
			case "price":
				return format.number(r.price, amountFormat(r.price));
			case "income":
				return format.number(r.income, amountFormat(r.income));
		}
	};

	return (
		<>
			<div className="overflow-x-auto">
				<table className="w-full text-sm">
					<thead className="text-muted-foreground">
						<tr>
							{columns.map((c) => (
								<SortHeader
									align={RIGHT.has(c) ? "right" : "left"}
									className={`px-1.5 py-1 ${RIGHT.has(c) ? "text-right" : "text-left"}`}
									key={c}
									onSort={table.onSort}
									sort={table.sort}
									sortKey={c}
								>
									{t(`col.${c}`)}
								</SortHeader>
							))}
						</tr>
					</thead>
					<tbody>
						{table.rows.map((r) => (
							<tr
								className="border-border border-t"
								key={`${r.seasonNo}-${r.window}-${r.seq}`}
							>
								{columns.map((c) => (
									<td
										className={`px-1.5 py-1 ${RIGHT.has(c) ? "text-right tabular-nums" : "text-left"}`}
										key={c}
									>
										{cell(c, r)}
									</td>
								))}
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
