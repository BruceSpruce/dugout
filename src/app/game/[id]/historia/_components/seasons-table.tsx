"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { SortHeader } from "~/components/ui/sort-header";
import { useTable } from "~/components/ui/use-table";
import { leagueKeyOf } from "~/i18n/labels";
import type { RouterOutputs } from "~/trpc/react";
import { outcomeClass } from "../../_components/board-goal";

type Row = RouterOutputs["game"]["history"]["seasons"][number];
type SortKey =
	| "season"
	| "league"
	| "move"
	| "goal"
	| "champion"
	| "position"
	| "won"
	| "drawn"
	| "lost"
	| "goals"
	| "goalDiff"
	| "points";

const ACCESSORS: Record<SortKey, (r: Row) => number | string | null> = {
	season: (r) => r.seasonNo,
	league: (r) => r.leagueApiId,
	move: (r) => r.move,
	goal: (r) => r.goal,
	champion: (r) => r.champion,
	position: (r) => r.position,
	won: (r) => r.won,
	drawn: (r) => r.drawn,
	lost: (r) => r.lost,
	goals: (r) => r.goalsFor,
	goalDiff: (r) => r.goalDiff,
	points: (r) => r.points,
};

const left = "py-1 pr-2";
const right = "py-1 pr-2 text-right";

export function SeasonsTable({
	gameId,
	rows,
}: {
	gameId: number;
	rows: Row[];
}) {
	const t = useTranslations("history");
	const tc = useTranslations("common");
	const tl = useTranslations("career.league");
	const tg = useTranslations("goal");
	const hint = useTranslations("columnHint");
	const table = useTable(rows, { accessors: ACCESSORS });
	const leagueName = (leagueApiId: number) => {
		const key = leagueKeyOf(leagueApiId);
		return key ? tl(key) : String(leagueApiId);
	};
	const hints: Partial<Record<SortKey, string>> = {
		move: hint("move"),
		goal: hint("goal"),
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
		<div className="overflow-x-auto">
			<table className="w-full text-left text-sm">
				<thead className="text-muted-foreground">
					<tr>
						{head("season", t("season"), left)}
						{head("league", t("league"), left)}
						{head("move", t("moveColumn"), left)}
						{head("goal", tg("history.column"), left)}
						{head("champion", t("champion"), left)}
						{head("position", t("yourPosition"), right, "right")}
						{head("won", tc("table.won"), right, "right")}
						{head("drawn", tc("table.drawn"), right, "right")}
						{head("lost", tc("table.lost"), right, "right")}
						{head("goals", tc("table.goals"), right, "right")}
						{head("goalDiff", tc("table.goalDiff"), right, "right")}
						{head("points", tc("table.points"), "py-1 text-right", "right")}
					</tr>
				</thead>
				<tbody>
					{table.rows.map((s) => (
						<tr className="border-border border-t" key={s.seasonNo}>
							<td className="py-1 pr-2">
								<Link
									className="text-link hover:underline"
									href={`/game/${gameId}/sezon/${s.seasonNo}`}
								>
									{t("seasonLink", { season: s.seasonNo })}
								</Link>
							</td>
							<td className="py-1 pr-2">{leagueName(s.leagueApiId)}</td>
							<td className="py-1 pr-2">{t(`move.${s.move ?? "unknown"}`)}</td>
							<td className="py-1 pr-2 whitespace-nowrap">
								{s.goal ? (
									<>
										{tg(`id.${s.goal}`)}
										{s.outcome ? (
											<span className={`block ${outcomeClass(s.outcome)}`}>
												{tg(`outcome.${s.outcome}`)}
											</span>
										) : null}
									</>
								) : (
									tg("history.none")
								)}
							</td>
							<td className="py-1 pr-2">{s.champion}</td>
							<td className="py-1 pr-2 text-right">{s.position}</td>
							<td className="py-1 pr-2 text-right">{s.won}</td>
							<td className="py-1 pr-2 text-right">{s.drawn}</td>
							<td className="py-1 pr-2 text-right">{s.lost}</td>
							<td className="py-1 pr-2 text-right">
								{s.goalsFor}:{s.goalsAgainst}
							</td>
							<td className="py-1 pr-2 text-right">{s.goalDiff}</td>
							<td className="py-1 text-right font-bold">{s.points}</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}
