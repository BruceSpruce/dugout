"use client";

// League table in the flashscore layout. All tabs and filters arrive in the props
// (buildStandings), so switching is local state only, without extra requests.

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";

import { ZONE_KINDS, type ZoneKind } from "~/server/game/league-zones";
import {
	HTFT_COMBOS,
	OVER_UNDER_THRESHOLDS,
	STANDINGS_FILTERS,
	type StandingRow,
	type Standings,
	type StandingsFilter,
} from "~/server/game/standings";
import { ClubBadge } from "./club-badge";
import { FormStrip } from "./form-strip";
import { pillClass } from "./pill";

type Tab = "table" | "form" | "overUnder" | "htft" | "scorers";
const TABS: Tab[] = ["table", "form", "overUnder", "htft", "scorers"];

export const ZONE_COLOR: Record<ZoneKind, string> = {
	promotion: "#2563eb",
	ucl: "#2563eb",
	promotionPlayoff: "#ea580c",
	uel: "#ea580c",
	uecl: "#0d9488",
	relegationPlayoff: "#db2777",
	relegation: "#dc2626",
};

const cell = "px-1.5 py-1 text-right tabular-nums";

/**
 * Frame of a table row whose club played the hovered form match: inset shadows on the cells
 * (box-shadow on <tr> is not drawn by every browser), sides only on the first and last cell.
 */
const FRAME = {
	first:
		"shadow-[inset_2px_0_0_#facc15,inset_0_2px_0_#facc15,inset_0_-2px_0_#facc15]",
	middle: "shadow-[inset_0_2px_0_#facc15,inset_0_-2px_0_#facc15]",
	last: "shadow-[inset_-2px_0_0_#facc15,inset_0_2px_0_#facc15,inset_0_-2px_0_#facc15]",
} as const;
const head = "px-1.5 py-1 text-right font-semibold";

type LeagueTableProps = {
	zones: (ZoneKind | null)[];
	/** Highlighted club; null = none (another league than the user's). */
	userClubId: number | null;
	/** Set = club names link to the club dashboard of this game. */
	gameId?: number;
} & (
	| { variant?: "full"; standings: Standings }
	/** Live match: the overall table only, without tabs and form. */
	| { variant: "live"; rows: StandingRow[] }
);

/** The live variant needs only `table.all`; the other tabs are never shown. */
function liveStandings(rows: StandingRow[]): Standings {
	const empty = { all: [], home: [], away: [] };
	return {
		table: { all: rows, home: [], away: [] },
		formTable: { all: [], home: [], away: [] },
		overUnder: empty,
		htft: empty,
		scorers: [],
		dataFromRound: null,
	};
}

export function LeagueTable(props: LeagueTableProps) {
	const { zones, userClubId } = props;
	const variant = props.variant ?? "full";
	const standings =
		props.variant === "live" ? liveStandings(props.rows) : props.standings;
	const t = useTranslations("common.table");
	const format = useFormatter();
	const [tab, setTab] = useState<Tab>("table");
	const [filter, setFilter] = useState<StandingsFilter>("all");
	const [threshold, setThreshold] = useState(2.5);
	/** Clubs of the form match under the pointer or focus (their rows get a frame). */
	const [framed, setFramed] = useState<readonly number[] | null>(null);
	const live = variant === "live";
	const current: Tab = live ? "table" : tab;

	const clubs = new Map(standings.table.all.map((r) => [r.clubId, r]));
	const rowClass = (clubId: number) =>
		clubId === userClubId
			? "bg-white/20 font-bold"
			: "border-t border-white/10";
	const frame = (clubId: number, part: keyof typeof FRAME) =>
		framed?.includes(clubId) ? FRAME[part] : "";
	const zoneOfPosition = (position: number) => zones[position - 1] ?? null;
	const usedZones = ZONE_KINDS.filter((z) => zones.includes(z));

	const pill = pillClass;

	return (
		<div className="flex flex-col gap-3">
			{live ? null : (
				<div className="flex flex-wrap gap-2">
					{TABS.map((x) => (
						<button
							className={pill(current === x)}
							key={x}
							onClick={() => setTab(x)}
							type="button"
						>
							{t(`tabs.${x}`)}
						</button>
					))}
				</div>
			)}
			{live || current === "scorers" ? null : (
				<div className="flex flex-wrap gap-2">
					{STANDINGS_FILTERS.map((f) => (
						<button
							className={pill(filter === f)}
							key={f}
							onClick={() => setFilter(f)}
							type="button"
						>
							{t(`filter.${f}`)}
						</button>
					))}
				</div>
			)}
			{current === "overUnder" ? (
				<div className="flex flex-wrap items-center gap-2 text-sm">
					<span className="text-green-200">{t("threshold")}</span>
					{OVER_UNDER_THRESHOLDS.map((x) => (
						<button
							className={pill(threshold === x)}
							key={x}
							onClick={() => setThreshold(x)}
							type="button"
						>
							{format.number(x, { minimumFractionDigits: 1 })}
						</button>
					))}
				</div>
			) : null}

			<div className="overflow-x-auto">
				{current === "table" || current === "form" ? (
					<table className="w-full text-sm">
						<thead className="text-green-200">
							<tr>
								<th className="px-1.5 py-1 text-left font-semibold">
									{t("position")}
								</th>
								<th className="px-1.5 py-1 text-left font-semibold">
									{t("club")}
								</th>
								<th className={head}>{t("played")}</th>
								<th className={head}>{t("won")}</th>
								<th className={head}>{t("drawn")}</th>
								<th className={head}>{t("lost")}</th>
								<th className={head}>{t("goals")}</th>
								<th className={head}>{t("goalDiff")}</th>
								<th className={head}>{t("points")}</th>
								{live ? null : (
									<th className="px-1.5 py-1 text-left font-semibold">
										{t("form")}
									</th>
								)}
							</tr>
						</thead>
						<tbody>
							{(current === "form"
								? standings.formTable[filter]
								: standings.table[live ? "all" : filter]
							).map((r) => (
								<tr className={rowClass(r.clubId)} key={r.clubId}>
									<td className={`px-1.5 py-1 ${frame(r.clubId, "first")}`}>
										<Position
											position={r.position}
											zone={
												filter === "all" && current === "table"
													? zoneOfPosition(r.position)
													: null
											}
										/>
									</td>
									<td className={`px-1.5 py-1 ${frame(r.clubId, "middle")}`}>
										<Club gameId={props.gameId} row={r} />
									</td>
									<td className={`${cell} ${frame(r.clubId, "middle")}`}>
										{r.played}
									</td>
									<td className={`${cell} ${frame(r.clubId, "middle")}`}>
										{r.won}
									</td>
									<td className={`${cell} ${frame(r.clubId, "middle")}`}>
										{r.drawn}
									</td>
									<td className={`${cell} ${frame(r.clubId, "middle")}`}>
										{r.lost}
									</td>
									<td className={`${cell} ${frame(r.clubId, "middle")}`}>
										{r.goalsFor}:{r.goalsAgainst}
									</td>
									<td className={`${cell} ${frame(r.clubId, "middle")}`}>
										{r.goalDiff}
									</td>
									<td
										className={`${cell} font-bold ${frame(r.clubId, live ? "last" : "middle")}`}
									>
										{r.points}
									</td>

									{live ? null : (
										<td className={`px-1.5 py-1 ${frame(r.clubId, "last")}`}>
											<FormStrip
												form={r.form}
												formMatches={r.formMatches}
												next={r.next}
												nextMatch={r.nextMatch}
												onFrame={setFramed}
											/>
										</td>
									)}
								</tr>
							))}
						</tbody>
					</table>
				) : null}

				{current === "overUnder" ? (
					<table className="w-full text-sm">
						<thead className="text-green-200">
							<tr>
								<th className="px-1.5 py-1 text-left font-semibold">
									{t("position")}
								</th>
								<th className="px-1.5 py-1 text-left font-semibold">
									{t("club")}
								</th>
								<th className={head}>{t("played")}</th>
								<th className={head}>{t("over")}</th>
								<th className={head}>{t("under")}</th>
								<th className={head}>{t("goals")}</th>
								<th className={head}>{t("average")}</th>
							</tr>
						</thead>
						<tbody>
							{(
								standings.overUnder[filter].find(
									(o) => o.threshold === threshold,
								)?.rows ?? []
							).map((r, i) => {
								const c = clubs.get(r.clubId);
								return (
									<tr className={rowClass(r.clubId)} key={r.clubId}>
										<td className="px-1.5 py-1">{i + 1}.</td>
										<td className="px-1.5 py-1">
											{c ? <Club gameId={props.gameId} row={c} /> : null}
										</td>
										<td className={cell}>{r.played}</td>
										<td className={cell}>{r.over}</td>
										<td className={cell}>{r.under}</td>
										<td className={cell}>{r.goalsTotal}</td>
										<td className={cell}>
											{format.number(r.played ? r.goalsTotal / r.played : 0, {
												minimumFractionDigits: 2,
												maximumFractionDigits: 2,
											})}
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				) : null}

				{current === "htft" ? (
					<table className="w-full text-sm">
						<thead className="text-green-200">
							<tr>
								<th className="px-1.5 py-1 text-left font-semibold">
									{t("position")}
								</th>
								<th className="px-1.5 py-1 text-left font-semibold">
									{t("club")}
								</th>
								<th className={head}>{t("played")}</th>
								{HTFT_COMBOS.map((c) => (
									<th className={head} key={c}>
										{t(`htft.${c}`)}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{standings.htft[filter].map((r, i) => {
								const c = clubs.get(r.clubId);
								return (
									<tr className={rowClass(r.clubId)} key={r.clubId}>
										<td className="px-1.5 py-1">{i + 1}.</td>
										<td className="px-1.5 py-1">
											{c ? <Club gameId={props.gameId} row={c} /> : null}
										</td>
										<td className={cell}>{r.played}</td>
										{HTFT_COMBOS.map((k) => (
											<td className={cell} key={k}>
												{r.counts[k]}
											</td>
										))}
									</tr>
								);
							})}
						</tbody>
					</table>
				) : null}

				{current === "scorers" ? (
					standings.scorers.length === 0 ? (
						<p className="text-green-100">{t("noScorers")}</p>
					) : (
						<table className="w-full text-sm">
							<thead className="text-green-200">
								<tr>
									<th className="px-1.5 py-1 text-left font-semibold">
										{t("position")}
									</th>
									<th className="px-1.5 py-1 text-left font-semibold">
										{t("player")}
									</th>
									<th className="px-1.5 py-1 text-left font-semibold">
										{t("club")}
									</th>
									<th className={head}>{t("goalsScored")}</th>
								</tr>
							</thead>
							<tbody>
								{standings.scorers.map((s) => {
									const c = clubs.get(s.clubId);
									return (
										<tr className={rowClass(s.clubId)} key={s.playerId}>
											<td className="px-1.5 py-1">{s.rank}.</td>
											<td className="px-1.5 py-1">
												{props.gameId === undefined ? (
													s.name
												) : (
													<Link
														className="hover:underline"
														href={`/game/${props.gameId}/pilkarz/${s.playerId}`}
													>
														{s.name}
													</Link>
												)}
											</td>
											<td className="px-1.5 py-1">
												{c ? <Club gameId={props.gameId} row={c} /> : null}
											</td>
											<td className={`${cell} font-bold`}>{s.goals}</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					)
				) : null}
			</div>

			{(current === "htft" || current === "scorers") &&
			standings.dataFromRound !== null ? (
				<p className="text-sm text-yellow-200">
					{t("dataFrom", { round: standings.dataFromRound })}
				</p>
			) : null}

			{(current === "table" || current === "form") &&
			(live || filter === "all") &&
			usedZones.length > 0 ? (
				<ul className="flex flex-col gap-1 text-sm text-green-100">
					{usedZones.map((z) => (
						<li className="flex items-center gap-2" key={z}>
							<span
								className="inline-block h-3 w-3 rounded-sm"
								style={{ backgroundColor: ZONE_COLOR[z] }}
							/>
							{t(`zones.${z}`)}
						</li>
					))}
				</ul>
			) : null}
		</div>
	);
}

function Position({
	position,
	zone,
}: {
	position: number;
	zone: ZoneKind | null;
}) {
	return (
		<span
			className="inline-flex h-6 w-6 items-center justify-center rounded text-xs font-bold"
			style={zone ? { backgroundColor: ZONE_COLOR[zone] } : undefined}
		>
			{position}.
		</span>
	);
}

function Club({ row, gameId }: { row: StandingRow; gameId?: number }) {
	return (
		<span className="flex items-center gap-2">
			<ClubBadge
				clubId={row.clubId}
				code={row.code}
				logoUrl={row.logoUrl}
				name={row.name}
			/>
			{gameId === undefined ? (
				<span className="truncate">{row.name}</span>
			) : (
				<Link
					className="truncate hover:underline"
					href={`/game/${gameId}/klub/${row.clubId}`}
				>
					{row.name}
				</Link>
			)}
		</span>
	);
}
