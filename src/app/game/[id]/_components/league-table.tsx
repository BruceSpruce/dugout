"use client";

// League table in the flashscore layout. All tabs and filters arrive in the props
// (buildStandings), so switching is local state only, without extra requests.

import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { HintTh } from "~/components/ui/hint";

import { Pagination } from "~/components/ui/pagination";
import { SortHeader } from "~/components/ui/sort-header";
import type { SortState } from "~/components/ui/table-sort";
import { useFitPageSize } from "~/components/ui/use-fit-page-size";
import { useTable } from "~/components/ui/use-table";

import type { LeagueRatingRow } from "~/server/game/league-ratings";
import { ZONE_KINDS, type ZoneKind } from "~/server/game/league-zones";
import {
	HTFT_COMBOS,
	type HtftCombo,
	OVER_UNDER_THRESHOLDS,
	type OverUnderRow,
	type ScorerRow,
	STANDINGS_FILTERS,
	type StandingRow,
	type Standings,
	type StandingsFilter,
} from "~/server/game/standings";
import { ClubBadge } from "./club-badge";
import {
	ClubSpeakers,
	useSpeakersSetting,
	useSpeechVoices,
} from "./club-speakers";
import { FormStrip } from "./form-strip";
import { pillClass } from "./pill";
import { ratingClass } from "./rating";

type Tab = "table" | "form" | "overUnder" | "htft" | "scorers" | "ratings";
const TABS: Tab[] = [
	"table",
	"form",
	"overUnder",
	"htft",
	"scorers",
	"ratings",
];

const TABLE_ACCESSORS = {
	position: (r: StandingRow) => r.position,
	club: (r: StandingRow) => r.name,
	played: (r: StandingRow) => r.played,
	won: (r: StandingRow) => r.won,
	drawn: (r: StandingRow) => r.drawn,
	lost: (r: StandingRow) => r.lost,
	goals: (r: StandingRow) => r.goalsFor,
	goalDiff: (r: StandingRow) => r.goalDiff,
	points: (r: StandingRow) => r.points,
};

type Ranked<T> = T & { rank: number };
const ranked = <T,>(rows: readonly T[]): Ranked<T>[] =>
	rows.map((r, i) => ({ ...r, rank: i + 1 }));

type OuKey =
	| "rank"
	| "club"
	| "played"
	| "over"
	| "under"
	| "goals"
	| "average";
type HtftKey = "rank" | "club" | "played" | HtftCombo;
type ScorerKey = "rank" | "player" | "club" | "goals";
type RatingKey = "rank" | "player" | "club" | "apps" | "avg";

const EMPTY_OU: OverUnderRow[] = [];

export const ZONE_COLOR: Record<ZoneKind, string> = {
	promotion: "bg-zone-promotion",
	ucl: "bg-zone-promotion",
	promotionPlayoff: "bg-zone-playoff",
	uel: "bg-zone-playoff",
	uecl: "bg-zone-europe",
	relegationPlayoff: "bg-zone-relegation-playoff",
	relegation: "bg-zone-relegation",
};

const cell = "px-1.5 py-1 text-right tabular-nums";

/**
 * Hover fill of the cells of a row whose club played the hovered form match (a background on <tr>
 * is not drawn by every browser). The user's own row gets none, so it keeps its highlight.
 */
const HOVER_FILL = "bg-accent";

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
		ratings: [],
		ratingsMinApps: 1,
		dataFromRound: null,
	};
}

export function LeagueTable(props: LeagueTableProps) {
	const { zones, userClubId } = props;
	const variant = props.variant ?? "full";
	const standings =
		props.variant === "live" ? liveStandings(props.rows) : props.standings;
	const t = useTranslations("common.table");
	const hint = useTranslations("columnHint");
	const locale = useLocale();
	const resultName = (r: "W" | "D" | "L") =>
		t(`resultName.${r}`).toLocaleLowerCase(locale);
	const format = useFormatter();
	const voices = useSpeechVoices();
	const [speakersOn, setSpeakersOn] = useSpeakersSetting();
	const [tab, setTab] = useState<Tab>("table");
	const [filter, setFilter] = useState<StandingsFilter>("all");
	const [threshold, setThreshold] = useState(2.5);
	/** Clubs of the form match under the pointer or focus (their rows get a frame). */
	const [framed, setFramed] = useState<readonly number[] | null>(null);
	const live = variant === "live";
	const current: Tab = live ? "table" : tab;

	const clubs = useMemo(
		() => new Map(standings.table.all.map((r) => [r.clubId, r])),
		[standings.table.all],
	);
	const clubName = useCallback(
		(id: number) => clubs.get(id)?.name ?? "",
		[clubs],
	);
	const isUser = (r: { clubId: number }) => r.clubId === userClubId;

	const mainRows =
		current === "form"
			? standings.formTable[filter]
			: standings.table[live ? "all" : filter];
	const mainTable = useTable(mainRows, { accessors: TABLE_ACCESSORS });

	const ouRows = useMemo(
		() =>
			ranked(
				standings.overUnder[filter].find((o) => o.threshold === threshold)
					?.rows ?? EMPTY_OU,
			),
		[standings.overUnder, filter, threshold],
	);
	const ouAccessors = useMemo(
		() =>
			({
				rank: (r) => r.rank,
				club: (r) => clubName(r.clubId),
				played: (r) => r.played,
				over: (r) => r.over,
				under: (r) => r.under,
				goals: (r) => r.goalsTotal,
				average: (r) => (r.played ? r.goalsTotal / r.played : 0),
			}) satisfies Record<OuKey, (r: Ranked<OverUnderRow>) => number | string>,
		[clubName],
	);
	const ouTable = useTable(ouRows, { accessors: ouAccessors });

	const htftRows = useMemo(
		() => ranked(standings.htft[filter]),
		[standings.htft, filter],
	);
	const htftAccessors = useMemo(
		() =>
			({
				rank: (r: (typeof htftRows)[number]) => r.rank,
				club: (r: (typeof htftRows)[number]) => clubName(r.clubId),
				played: (r: (typeof htftRows)[number]) => r.played,
				...Object.fromEntries(
					HTFT_COMBOS.map((c) => [
						c,
						(r: (typeof htftRows)[number]) => r.counts[c],
					]),
				),
			}) as Record<HtftKey, (r: (typeof htftRows)[number]) => number | string>,
		[clubName],
	);
	const htftTable = useTable(htftRows, { accessors: htftAccessors });

	const scorerAccessors = useMemo(
		() =>
			({
				rank: (r) => r.rank,
				player: (r) => r.name,
				club: (r) => clubName(r.clubId),
				goals: (r) => r.goals,
			}) satisfies Record<ScorerKey, (r: ScorerRow) => number | string>,
		[clubName],
	);
	const scorerFit = useFitPageSize();
	const scorerTable = useTable(standings.scorers, {
		accessors: scorerAccessors,
		isFocus: isUser,
		pageSize: scorerFit.pageSize,
	});

	const ratingRows = useMemo(
		() => ranked(standings.ratings),
		[standings.ratings],
	);
	const ratingAccessors = useMemo(
		() =>
			({
				rank: (r) => r.rank,
				player: (r) => r.name,
				club: (r) => clubName(r.clubId),
				apps: (r) => r.ratedApps,
				avg: (r) => r.avg,
			}) satisfies Record<
				RatingKey,
				(r: Ranked<LeagueRatingRow>) => number | string
			>,
		[clubName],
	);
	const ratingFit = useFitPageSize();
	const ratingTable = useTable(ratingRows, {
		accessors: ratingAccessors,
		isFocus: isUser,
		pageSize: ratingFit.pageSize,
	});
	const rowClass = (clubId: number) =>
		clubId === userClubId ? "bg-highlight font-bold" : "border-t border-border";
	const frame = (clubId: number) =>
		clubId !== userClubId && framed?.includes(clubId) ? HOVER_FILL : "";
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
			{live || current === "scorers" || current === "ratings" ? null : (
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
					{current === "table" || current === "form" ? (
						<button
							aria-label={t("speech.toggle")}
							aria-pressed={speakersOn}
							className="text-muted-foreground hover:text-foreground focus-visible:ring-ring ml-auto rounded px-2 py-1 text-sm focus-visible:ring-2 focus-visible:outline-none"
							onClick={() => setSpeakersOn(!speakersOn)}
							title={t("speech.toggle")}
							type="button"
						>
							{speakersOn ? "🔈" : "🔇"}
						</button>
					) : null}
				</div>
			)}
			{current === "overUnder" ? (
				<div className="flex flex-wrap items-center gap-2 text-sm">
					<span className="text-muted-foreground">{t("threshold")}</span>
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
						<thead className="text-muted-foreground">
							<tr>
								<Col left live={live} sortKey="position" state={mainTable}>
									{t("position")}
								</Col>
								<Col left live={live} sortKey="club" state={mainTable}>
									{t("club")}
								</Col>
								<Col
									hint={hint("played")}
									live={live}
									sortKey="played"
									state={mainTable}
								>
									{t("played")}
								</Col>
								<Col
									hint={hint("won")}
									live={live}
									sortKey="won"
									state={mainTable}
								>
									{t("won")}
								</Col>
								<Col
									hint={hint("drawn")}
									live={live}
									sortKey="drawn"
									state={mainTable}
								>
									{t("drawn")}
								</Col>
								<Col
									hint={hint("lost")}
									live={live}
									sortKey="lost"
									state={mainTable}
								>
									{t("lost")}
								</Col>
								<Col
									hint={hint("goals")}
									live={live}
									sortKey="goals"
									state={mainTable}
								>
									{t("goals")}
								</Col>
								<Col
									hint={hint("goalDiff")}
									live={live}
									sortKey="goalDiff"
									state={mainTable}
								>
									{t("goalDiff")}
								</Col>
								<Col
									hint={hint("tablePoints")}
									live={live}
									sortKey="points"
									state={mainTable}
								>
									{t("points")}
								</Col>
								{live ? null : (
									<HintTh
										className="px-1.5 py-1 text-left font-semibold"
										hint={hint("form")}
									>
										{t("form")}
									</HintTh>
								)}
							</tr>
						</thead>
						<tbody>
							{mainTable.rows.map((r) => (
								<tr className={rowClass(r.clubId)} key={r.clubId}>
									<td className={`px-1.5 py-1 ${frame(r.clubId)}`}>
										<Position
											position={r.position}
											zone={
												filter === "all" && current === "table"
													? zoneOfPosition(r.position)
													: null
											}
										/>
									</td>
									<td className={`px-1.5 py-1 ${frame(r.clubId)}`}>
										<Club
											gameId={props.gameId}
											row={r}
											voices={speakersOn ? voices : undefined}
										/>
									</td>
									<td className={`${cell} ${frame(r.clubId)}`}>{r.played}</td>
									<td className={`${cell} ${frame(r.clubId)}`}>{r.won}</td>
									<td className={`${cell} ${frame(r.clubId)}`}>{r.drawn}</td>
									<td className={`${cell} ${frame(r.clubId)}`}>{r.lost}</td>
									<td className={`${cell} ${frame(r.clubId)}`}>
										{r.goalsFor}:{r.goalsAgainst}
									</td>
									<td className={`${cell} ${frame(r.clubId)}`}>{r.goalDiff}</td>
									<td className={`${cell} font-bold ${frame(r.clubId)}`}>
										{r.points}
									</td>

									{live ? null : (
										<td className={`px-1.5 py-1 ${frame(r.clubId)}`}>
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
						<thead className="text-muted-foreground">
							<tr>
								<Col left sortKey="rank" state={ouTable}>
									{t("position")}
								</Col>
								<Col left sortKey="club" state={ouTable}>
									{t("club")}
								</Col>
								<Col hint={hint("played")} sortKey="played" state={ouTable}>
									{t("played")}
								</Col>
								<Col hint={hint("over")} sortKey="over" state={ouTable}>
									{t("over")}
								</Col>
								<Col hint={hint("under")} sortKey="under" state={ouTable}>
									{t("under")}
								</Col>
								<Col hint={hint("goalsTotal")} sortKey="goals" state={ouTable}>
									{t("goals")}
								</Col>
								<Col hint={hint("average")} sortKey="average" state={ouTable}>
									{t("average")}
								</Col>
							</tr>
						</thead>
						<tbody>
							{ouTable.rows.map((r) => {
								const c = clubs.get(r.clubId);
								return (
									<tr className={rowClass(r.clubId)} key={r.clubId}>
										<td className="px-1.5 py-1">{r.rank}.</td>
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
						<thead className="text-muted-foreground">
							<tr>
								<Col left sortKey="rank" state={htftTable}>
									{t("position")}
								</Col>
								<Col left sortKey="club" state={htftTable}>
									{t("club")}
								</Col>
								<Col hint={hint("played")} sortKey="played" state={htftTable}>
									{t("played")}
								</Col>
								{HTFT_COMBOS.map((c) => (
									<Col
										hint={hint("htft", {
											half: resultName(c[0] as "W" | "D" | "L"),
											full: resultName(c[1] as "W" | "D" | "L"),
										})}
										key={c}
										sortKey={c}
										state={htftTable}
									>
										{t(`htft.${c}`)}
									</Col>
								))}
							</tr>
						</thead>
						<tbody>
							{htftTable.rows.map((r) => {
								const c = clubs.get(r.clubId);
								return (
									<tr className={rowClass(r.clubId)} key={r.clubId}>
										<td className="px-1.5 py-1">{r.rank}.</td>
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
						<p className="text-muted-foreground">{t("noScorers")}</p>
					) : (
						<table className="w-full text-sm" ref={scorerFit.ref}>
							<thead className="text-muted-foreground">
								<tr>
									<Col left sortKey="rank" state={scorerTable}>
										{t("position")}
									</Col>
									<Col left sortKey="player" state={scorerTable}>
										{t("player")}
									</Col>
									<Col left sortKey="club" state={scorerTable}>
										{t("club")}
									</Col>
									<Col sortKey="goals" state={scorerTable}>
										{t("goalsScored")}
									</Col>
								</tr>
							</thead>
							<tbody>
								{scorerTable.rows.map((s) => {
									const c = clubs.get(s.clubId);
									return (
										<tr className={rowClass(s.clubId)} key={s.playerId}>
											<td className="px-1.5 py-1">{s.rank}.</td>
											<td className="px-1.5 py-1">
												<PlayerName
													gameId={props.gameId}
													name={s.name}
													playerId={s.playerId}
												/>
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

				{current === "ratings" ? (
					<div className="flex flex-col gap-2">
						{ratingRows.length === 0 ? (
							<p className="text-muted-foreground">{t("ratings.none")}</p>
						) : (
							<table className="w-full text-sm" ref={ratingFit.ref}>
								<thead className="text-muted-foreground">
									<tr>
										<Col left sortKey="rank" state={ratingTable}>
											{t("position")}
										</Col>
										<Col left sortKey="player" state={ratingTable}>
											{t("player")}
										</Col>
										<Col left sortKey="club" state={ratingTable}>
											{t("club")}
										</Col>
										<Col
											hint={hint("ratedApps")}
											sortKey="apps"
											state={ratingTable}
										>
											{t("ratings.apps")}
										</Col>
										<Col
											hint={hint("avgRating")}
											sortKey="avg"
											state={ratingTable}
										>
											{t("ratings.avg")}
										</Col>
									</tr>
								</thead>
								<tbody>
									{ratingTable.rows.map((r) => {
										const c = clubs.get(r.clubId);
										return (
											<tr
												className={rowClass(r.clubId)}
												key={`${r.playerId}-${r.clubId}`}
											>
												<td className="px-1.5 py-1">{r.rank}.</td>
												<td className="px-1.5 py-1">
													<PlayerName
														gameId={props.gameId}
														name={r.name}
														playerId={r.playerId}
													/>
												</td>
												<td className="px-1.5 py-1">
													{c ? <Club gameId={props.gameId} row={c} /> : null}
												</td>
												<td className={cell}>{r.ratedApps}</td>
												<td className={cell}>
													<span
														className={`text-surface inline-block rounded-sm px-1.5 font-bold ${ratingClass(r.avg, false)}`}
													>
														{format.number(r.avg, {
															minimumFractionDigits: 1,
															maximumFractionDigits: 1,
														})}
													</span>
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						)}
						<p className="text-muted-foreground text-xs">
							{t("ratings.minApps", { min: standings.ratingsMinApps })}
						</p>
					</div>
				) : null}
			</div>

			{current === "scorers" && standings.scorers.length > 0 ? (
				<Pagination
					onPage={scorerTable.setPage}
					page={scorerTable.page}
					pages={scorerTable.pages}
				/>
			) : null}
			{current === "ratings" && ratingRows.length > 0 ? (
				<Pagination
					onPage={ratingTable.setPage}
					page={ratingTable.page}
					pages={ratingTable.pages}
				/>
			) : null}

			{(current === "htft" || current === "scorers") &&
			standings.dataFromRound !== null ? (
				<p className="text-warning text-sm">
					{t("dataFrom", { round: standings.dataFromRound })}
				</p>
			) : null}

			{(current === "table" || current === "form") &&
			(live || filter === "all") &&
			usedZones.length > 0 ? (
				<ul className="text-muted-foreground flex flex-col gap-1 text-sm">
					{usedZones.map((z) => (
						<li className="flex items-center gap-2" key={z}>
							<span
								className={`inline-block h-3 w-3 rounded-sm ${ZONE_COLOR[z]}`}
							/>
							{t(`zones.${z}`)}
						</li>
					))}
				</ul>
			) : null}
		</div>
	);
}

function Col<K extends string>({
	sortKey,
	state,
	left = false,
	live = false,
	hint,
	children,
}: {
	sortKey: K;
	state: { sort: SortState<K>; onSort: (key: K) => void };
	left?: boolean;
	/** The live variant has no sorting. */
	live?: boolean;
	hint?: string;
	children: ReactNode;
}) {
	const className = left
		? "px-1.5 py-1 text-left font-semibold"
		: "px-1.5 py-1 text-right font-semibold";
	if (live) {
		return (
			<HintTh className={className} hint={hint}>
				{children}
			</HintTh>
		);
	}
	return (
		<SortHeader
			align={left ? "left" : "right"}
			className={className}
			hint={hint}
			onSort={state.onSort}
			sort={state.sort}
			sortKey={sortKey}
		>
			{children}
		</SortHeader>
	);
}

function PlayerName({
	gameId,
	name,
	playerId,
}: {
	gameId?: number;
	name: string;
	playerId: number;
}) {
	if (gameId === undefined) return <>{name}</>;
	return (
		<Link
			className="hover:underline"
			href={`/game/${gameId}/pilkarz/${playerId}`}
		>
			{name}
		</Link>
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
			className={`text-foreground inline-flex h-6 w-6 items-center justify-center rounded text-xs font-bold ${zone ? ZONE_COLOR[zone] : ""}`}
		>
			{position}.
		</span>
	);
}

function Club({
	row,
	gameId,
	voices,
}: {
	row: StandingRow;
	gameId?: number;
	/** Set = speaker buttons after the name (null = voices not available yet). */
	voices?: readonly SpeechSynthesisVoice[] | null;
}) {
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
			{voices === undefined ? null : (
				<ClubSpeakers country={row.country} name={row.name} voices={voices} />
			)}
		</span>
	);
}
