"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { Pagination } from "~/components/ui/pagination";
import { PotentialStars } from "~/components/ui/potential-stars";
import { SortHeader } from "~/components/ui/sort-header";
import { useTable } from "~/components/ui/use-table";
import { POSITION_IDS } from "~/i18n/labels";
import type { GenerationRow } from "~/server/game/generation-history";

const ACCESSORS = {
	player: (r: GenerationRow) => r.playerName,
	position: (r: GenerationRow) => POSITION_IDS.indexOf(r.position),
	age: (r: GenerationRow) => r.age,
	overall: (r: GenerationRow) => r.overall,
	potential: (r: GenerationRow) => r.potentialStars,
};

type Column = keyof typeof ACCESSORS;

const JOINED: Column[] = ["player", "position", "age", "overall", "potential"];
const RETIRED: Column[] = ["player", "position", "age", "overall"];

const alignOf = (c: Column) =>
	c === "age" || c === "overall" ? "right" : "left";

/** Academy players or retirements of one season; sortable, paged. */
export function GenerationsTable({
	gameId,
	kind,
	rows,
}: {
	gameId: number;
	kind: GenerationRow["kind"];
	rows: readonly GenerationRow[];
}) {
	const t = useTranslations("club.generations.col");
	const tpos = useTranslations("labels.position");
	const hint = useTranslations("columnHint");
	const potentialHint = useTranslations("common.potential")("hint");
	const format = useFormatter();
	const table = useTable(rows, { accessors: ACCESSORS, pageSize: 10 });

	const cell = (column: Column, r: GenerationRow) => {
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
				return r.age;
			case "overall":
				return format.number(r.overall, {
					minimumFractionDigits: 1,
					maximumFractionDigits: 1,
				});
			case "potential":
				return <PotentialStars empty="—" stars={r.potentialStars} />;
		}
	};

	const columns = kind === "joined" ? JOINED : RETIRED;
	return (
		<>
			<div className="overflow-x-auto">
				<table className="w-full text-sm">
					<thead className="text-muted-foreground">
						<tr>
							{columns.map((c) => (
								<SortHeader
									align={alignOf(c)}
									className={`px-1.5 py-1 ${alignOf(c) === "right" ? "text-right" : "text-left"}`}
									hint={
										c === "overall"
											? hint("overall")
											: c === "potential"
												? potentialHint
												: undefined
									}
									key={c}
									onSort={table.onSort}
									sort={table.sort}
									sortKey={c}
								>
									{t(c)}
								</SortHeader>
							))}
						</tr>
					</thead>
					<tbody>
						{table.rows.map((r) => (
							<tr className="border-border border-t" key={r.playerId}>
								{columns.map((c) => (
									<td
										className={`px-1.5 py-1 ${alignOf(c) === "right" ? "text-right tabular-nums" : "text-left"}`}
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
