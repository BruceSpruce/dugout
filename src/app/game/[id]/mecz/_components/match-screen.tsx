"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button, buttonClass } from "~/components/ui/button";
import { HintTh } from "~/components/ui/hint";
import { Panel } from "~/components/ui/panel";
import { PitchView, PlayerIcon } from "~/components/ui/pitch-view";
import { Tabs } from "~/components/ui/tabs";
import { EXTRA_TIME_END, FULL_TIME } from "~/engine/live-match";
import {
	FORMATIONS,
	type FormationId,
	type Role,
	type Style,
} from "~/engine/tactics";
import {
	CALENDAR,
	type CupId,
	type PlayoffStage,
} from "~/engine/world-calendar";
import { appErrorOf, type ErrorKey, errorText } from "~/i18n/error-text";
import { cupKeyOf, cupRoundKey, isStyle, STYLE_IDS } from "~/i18n/labels";
import type { MatchViewPlayerStats } from "~/server/game/match-flow";
import { offList, onOptions } from "~/server/game/sub-hints";
import { api, type RouterOutputs } from "~/trpc/react";
import { DrawPrompt, useDrawWindow } from "../../_components/draw-choice";
import { LeagueBadge } from "../../_components/league-badge";
import { LeagueTable } from "../../_components/league-table";
import { useNameWithFlag } from "../../_components/player-flag";
import {
	deltaClass,
	deltaFormat,
	effectFormat,
} from "../../_components/points-format";
import { ratingClass } from "../../_components/rating";
import { TransferStartGate } from "../../_components/transfer-window";
import { EXIT_TICK_TIMEOUT_MS, leaveMatch, waitUntilIdle } from "./leave";
import { shotsOrSaves } from "./player-stats";
import { barShares, bestRating } from "./rating";
import { revealedEvents, shootoutReveal } from "./shootout";
import { useMatchSounds } from "./use-match-sounds";

type MatchView = NonNullable<RouterOutputs["match"]["view"]>;
type ViewEvent = MatchView["events"][number];
type ViewSide = MatchView["home"];
type SideStats = ViewSide["stats"];

const FORMATION_IDS = Object.keys(FORMATIONS) as FormationId[];
const ONE_DECIMAL = {
	minimumFractionDigits: 1,
	maximumFractionDigits: 1,
} as const;
const SPEEDS = [1, 2, 4] as const;

const isFormation = (x: string): x is FormationId => x in FORMATIONS;

/** Rows of the statistics tab, in Flashscore order. */
const STAT_ROWS = [
	"possession",
	"shots",
	"shotsOn",
	"keyPasses",
	"passes",
	"passAccuracy",
	"tackles",
	"fouls",
	"yellow",
	"red",
	"saves",
] as const satisfies readonly (keyof SideStats)[];
/** Statistics shown as a percentage. */
const PERCENT_ROWS = new Set<keyof SideStats>(["possession", "passAccuracy"]);

type MatchT = ReturnType<typeof useTranslations<"match">>;
type LabelsT = ReturnType<typeof useTranslations<"labels">>;

/** Style label; an unknown style id (not expected from the server) is shown as is. */
const styleLabel = (tl: LabelsT, style: string | undefined): string =>
	style && isStyle(style) ? tl(`style.${style}`) : (style ?? "");

type ViewPlayer = NonNullable<ViewSide["slots"][number]["player"]>;

/** Card icons for a select label: yellow, second yellow, red. */
const cardMarks = (p: ViewPlayer): string => {
	if (p.cards.red === "second-yellow") return "🟨🟥";
	if (p.cards.red === "red") return "🟥";
	return p.cards.yellow ? "🟨" : "";
};

/** Season yellows toward a ban, "3/5" (nothing without yellows). */
const yellowMark = (t: MatchT, p: ViewPlayer): string =>
	p.yellowCount > 0 && p.yellowBanAt !== null
		? t("yellowsToBan", { n: p.yellowCount, max: p.yellowBanAt })
		: "";

const joinParts = (parts: (string | false | null | undefined)[]): string =>
	parts.filter((x) => x).join(" · ");

const selectClass =
	"rounded border border-border bg-surface px-2 py-1 text-sm text-foreground disabled:opacity-50";

function EventIcon({
	kind,
	scored,
	outcome,
	penalty,
}: Pick<ViewEvent, "kind" | "scored" | "outcome" | "penalty">) {
	const t = useTranslations("match");
	switch (kind) {
		case "goal":
			return <span className="text-foreground font-bold">{t("goalIcon")}</span>;
		case "shot":
			if (penalty) return <span className="text-danger font-bold">✕</span>;
			return (
				<span
					className={
						outcome === "saved"
							? "text-info"
							: "text-muted-foreground opacity-70"
					}
				>
					{outcome === "saved" ? "◉" : "○"}
				</span>
			);
		case "error":
			return <span className="text-warning font-bold">!</span>;
		case "yellow":
			return <span className="bg-card-yellow inline-block h-3.5 w-2.5" />;
		case "second-yellow":
			return (
				<span className="inline-flex gap-0.5">
					<span className="bg-card-yellow inline-block h-3.5 w-2.5" />
					<span className="bg-card-red inline-block h-3.5 w-2.5" />
				</span>
			);
		case "red":
			return <span className="bg-card-red inline-block h-3.5 w-2.5" />;
		case "injury":
			return <span className="text-danger font-bold">+</span>;
		case "sub":
			return <span className="text-success font-bold">⇄</span>;
		case "tactic":
			return <span className="text-success font-bold">T</span>;
		case "penalty":
			return scored ? (
				<span className="text-success font-bold">●</span>
			) : (
				<span className="text-danger font-bold">✕</span>
			);
		default:
			return <span className="text-muted-foreground">|</span>;
	}
}

/** Feed line of an event, built from the event data in the player's language. */
function eventText(
	t: MatchT,
	tl: LabelsT,
	e: ViewEvent,
	sideName: string,
): string {
	const player = e.playerName ?? "";
	switch (e.kind) {
		case "goal":
			if (e.penalty) return t("event.goalPenalty", { player, team: sideName });
			return e.assistName
				? t("event.goalAssist", {
						player,
						team: sideName,
						assist: e.assistName,
					})
				: t("event.goal", { player, team: sideName });
		case "shot":
			if (e.penalty) {
				return t("event.penaltyMissed", {
					player,
					team: sideName,
					outcome: e.outcome ?? "off",
				});
			}
			switch (e.outcome) {
				case "saved":
					return t("event.shotSaved", { player, team: sideName });
				case "blocked":
					return t("event.shotBlocked", { player, team: sideName });
				default:
					return t("event.shotOff", { player, team: sideName });
			}
		case "error":
			return t("event.error", { player, team: sideName });
		case "yellow":
			return t("event.yellow", { player, team: sideName });
		case "second-yellow":
			return t("event.secondYellow", { player, team: sideName });
		case "red":
			return t("event.red", { player, team: sideName });
		case "injury":
			return t("event.injury", { player, team: sideName });
		case "sub":
			return t("event.sub", {
				team: sideName,
				playerIn: e.inPlayerName ?? "?",
				playerOut: e.playerName ?? "?",
				by: e.by ?? "player",
			});
		case "tactic":
			return t("event.tactic", {
				team: sideName,
				formation: e.formation ?? "",
				style: styleLabel(tl, e.style),
			});
		case "half-time":
			return t("event.halfTime");
		case "full-time":
			return t("event.fullTime");
		case "extraTimeStart":
			return t("event.extraTimeStart");
		case "extraTimeHalf":
			return t("event.extraTimeHalf");
		case "extraTimeEnd":
			return t("event.extraTimeEnd");
		case "penalty":
			return t("event.penalty", {
				player,
				team: sideName,
				scored: e.scored ? "yes" : "no",
				home: e.penalties?.home ?? 0,
				away: e.penalties?.away ?? 0,
			});
		case "shootoutEnd":
			return t("event.shootoutEnd", { team: sideName });
		case "tieDecided":
			return t("event.tieDecided", { team: sideName });
	}
}

/** Flashscore rating box: one decimal, "–" below 10 minutes; `best` = best rating of the match. */
function RatingBox({
	rating,
	best,
}: {
	rating: number | null;
	best: number | null;
}) {
	const t = useTranslations("match");
	const format = useFormatter();
	return (
		<span
			className={`text-surface inline-flex h-5 min-w-8 items-center justify-center rounded-sm px-1 text-xs font-bold tabular-nums ${ratingClass(rating, rating !== null && rating === best)}`}
			title={rating === null ? t("ratingNone") : t("rating")}
		>
			{rating === null
				? "–"
				: format.number(rating, {
						minimumFractionDigits: 1,
						maximumFractionDigits: 1,
					})}
		</span>
	);
}

/** One ball per goal, read out as their number. */
function GoalBalls({ goals }: { goals: number }) {
	const t = useTranslations("match");
	if (goals <= 0) return null;
	const label = t("goalsScored", { n: goals });
	return (
		<span aria-label={label} className="ml-1 shrink-0" role="img" title={label}>
			<span aria-hidden="true">{"⚽".repeat(goals)}</span>
		</span>
	);
}

/** A substitute's current boost, on a line of its own: next to the name it would squeeze it out of a narrow table. */
function ImpulseMark({ pct }: { pct: number | null }) {
	const t = useTranslations("match");
	if (pct === null) return null;
	const label = t("impulse", { pct });
	return (
		<span
			aria-label={label}
			className="text-success text-2xs block"
			role="img"
			title={label}
		>
			<span aria-hidden="true">{t("impulseShort", { pct })}</span>
		</span>
	);
}

/** Columns of the players' table, in order; `player` takes the free width. */
const PLAYER_COLUMNS = [
	"position",
	"player",
	"assists",
	"shots",
	"keyPasses",
	"passes",
	"condition",
	"rating",
] as const;

/** Columns of the player tables with an explanation (columnHint). */
const HINT_KEY: Partial<
	Record<
		(typeof PLAYER_COLUMNS)[number],
		"assists" | "shots" | "keyPasses" | "passes" | "condition" | "matchRating"
	>
> = {
	assists: "assists",
	shots: "shots",
	keyPasses: "keyPasses",
	passes: "passes",
	condition: "condition",
	rating: "matchRating",
};

const numberCell =
	"pr-0.5 pl-1 text-right text-xs tabular-nums whitespace-nowrap";

/** One player's line. `slotRole` = null for a player who has left the pitch. */
function PlayerRow({
	player,
	slotRole,
	stats,
	rating,
	condition,
	best,
	gameId,
	impulse = null,
}: {
	player: ViewPlayer | null;
	slotRole: Role | null;
	stats: MatchViewPlayerStats | null;
	rating: number | null;
	condition: number | null;
	best: number | null;
	gameId?: number;
	/** Only for players on the pitch. */
	impulse?: number | null;
}) {
	const t = useTranslations("match");
	const tl = useTranslations("labels");
	const roleCell = (
		<td className="pr-1 text-xs whitespace-nowrap">
			{slotRole ? (
				<span className="text-muted-foreground">{tl(`role.${slotRole}`)}</span>
			) : player ? (
				tl(`position.${player.position}`)
			) : null}
		</td>
	);
	if (!player) {
		return (
			<tr className="border-border border-t">
				{roleCell}
				<td
					className="text-danger px-1 py-0.5"
					colSpan={PLAYER_COLUMNS.length - 1}
				>
					{t("emptySlot")}
				</td>
			</tr>
		);
	}
	const shown =
		stats && shotsOrSaves({ role: slotRole, position: player.position, stats });
	const cards = cardMarks(player);
	return (
		<tr className="border-border border-t">
			{roleCell}
			<th
				className="w-full max-w-0 px-1 py-0.5 text-left font-normal"
				scope="row"
			>
				<span className="flex items-center">
					<SubPairMark pair={player.subPair} />
					<span className="min-w-0 truncate" title={player.name}>
						<MatchPlayerName
							gameId={gameId}
							name={player.name}
							playerId={player.playerId}
						/>
					</span>
					{cards ? <span className="ml-1 shrink-0">{cards}</span> : null}
					<GoalBalls goals={stats?.goals ?? 0} />
				</span>
				<ImpulseMark pct={impulse} />
			</th>
			<td className={numberCell}>{stats?.assists}</td>
			<td className={numberCell}>
				{shown
					? shown.kind === "saves"
						? t("savesShort", { n: shown.value })
						: shown.value
					: null}
			</td>
			<td className={numberCell}>{stats?.keyPasses}</td>
			<td className={numberCell}>
				{stats ? `${stats.passesOk}/${stats.passes}` : null}
			</td>
			<td className={`text-muted-foreground ${numberCell}`}>
				{condition !== null ? `${Math.round(condition)}%` : null}
			</td>
			<td className="pl-1 text-right">
				<RatingBox best={best} rating={rating} />
			</td>
		</tr>
	);
}

/** Every rating of the match so far: players on the pitch and those who left it. */
const ratingsOf = (side: ViewSide): (number | null)[] => [
	...side.slots.map((s) => s.rating),
	...side.left.map((p) => p.rating),
];

const SUB_PAIR_BG = [
	"bg-sub-pair-1",
	"bg-sub-pair-2",
	"bg-sub-pair-3",
	"bg-sub-pair-4",
	"bg-sub-pair-5",
] as const;

/** Marker shared by the player taken off and the one who replaced him (colour and number of the substitution). */
function SubPairMark({ pair }: { pair: number | null }) {
	if (pair === null) return null;
	return (
		<span
			className={`text-badge-foreground text-2xs mr-1 inline-block min-w-4 shrink-0 rounded-sm px-1 text-center font-bold ${SUB_PAIR_BG[pair % SUB_PAIR_BG.length]}`}
		>
			{pair + 1}
		</span>
	);
}

/** Name of a player: a link to his dashboard only when `gameId` is set (paused or finished match), plain text while the clock runs. */
function MatchPlayerName({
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
			href={`/game/${gameId}/pilkarz/${playerId}?z=mecz`}
		>
			{name}
		</Link>
	);
}

/** `title` = "home"/"away" label; null on a neutral pitch. `gameId` set = names link to the player dashboard. */
function Pitch({
	side,
	title,
	best,
	gameId,
}: {
	side: ViewSide;
	title: string | null;
	best: number | null;
	gameId?: number;
}) {
	const t = useTranslations("match");
	const hint = useTranslations("columnHint");
	const tl = useTranslations("labels");
	return (
		<Panel className="min-w-0" padding="sm">
			<h3 className="mb-1 text-sm font-bold">
				{title ? `${title}: ` : null}
				{side.name}{" "}
				<span className="text-muted-foreground font-normal">
					({side.tactic.formation}, {styleLabel(tl, side.tactic.style)})
				</span>
			</h3>
			<div className="relative overflow-x-auto">
				<table className="w-full min-w-72 text-sm">
					<thead className="text-muted-foreground text-xs">
						<tr>
							{PLAYER_COLUMNS.map((column) => (
								<HintTh
									className={`px-0.5 font-normal whitespace-nowrap first:pl-0 last:pr-0 ${
										column === "position" || column === "player"
											? "text-left"
											: "text-right"
									}`}
									hint={HINT_KEY[column] && hint(HINT_KEY[column])}
									key={column}
								>
									<span aria-hidden="true">{t(`column.${column}.short`)}</span>
									<span className="sr-only">{t(`column.${column}.full`)}</span>
								</HintTh>
							))}
						</tr>
					</thead>
					<tbody>
						{side.slots.map((s, i) => (
							<PlayerRow
								best={best}
								condition={s.condition}
								gameId={gameId}
								impulse={s.impulse}
								// biome-ignore lint/suspicious/noArrayIndexKey: positional formation slots
								key={i}
								player={s.player}
								rating={s.rating}
								slotRole={s.role}
								stats={s.stats}
							/>
						))}
					</tbody>
					{side.left.length > 0 ? (
						<tbody className="text-muted-foreground">
							<tr>
								<th
									className="pt-2 text-left text-xs font-normal"
									colSpan={PLAYER_COLUMNS.length}
									scope="rowgroup"
								>
									{t("left")}
								</th>
							</tr>
							{side.left.map((p) => (
								<PlayerRow
									best={best}
									condition={null}
									gameId={gameId}
									key={p.playerId}
									player={p}
									rating={p.rating}
									slotRole={null}
									stats={p.stats}
								/>
							))}
						</tbody>
					) : null}
				</table>
			</div>
			<div className="text-muted-foreground mt-2 text-xs">{t("bench")}</div>
			<ul className="text-sm">
				{side.bench.map((p) => (
					<li className="flex justify-between gap-2" key={p.playerId}>
						<span>
							<MatchPlayerName
								gameId={gameId}
								name={p.name}
								playerId={p.playerId}
							/>
						</span>
						<span className="text-muted-foreground tabular-nums">
							{tl(`position.${p.position}`)}
						</span>
					</li>
				))}
			</ul>
		</Panel>
	);
}

/** Statistics tab: Flashscore paired bars, the leading side's bar highlighted. */
function StatsTable({ home, away }: { home: SideStats; away: SideStats }) {
	const t = useTranslations("match");
	const shown = (key: keyof SideStats, value: number | null) =>
		value === null
			? "–"
			: PERCENT_ROWS.has(key)
				? t("percent", { value })
				: String(value);
	const bar = (lead: boolean) =>
		lead ? "bg-success" : "bg-muted-foreground/40";
	return (
		<ul className="flex flex-col gap-3">
			{STAT_ROWS.map((key) => {
				const h = home[key];
				const a = away[key];
				const share = barShares(h ?? 0, a ?? 0);
				return (
					<li key={key}>
						<div className="grid grid-cols-[3rem_1fr_3rem] items-center text-sm">
							<span className="font-bold tabular-nums">{shown(key, h)}</span>
							<span className="text-muted-foreground text-center">
								{t(`stat.${key}`)}
							</span>
							<span className="text-right font-bold tabular-nums">
								{shown(key, a)}
							</span>
						</div>
						<div className="mt-1 flex gap-1">
							<div className="bg-surface-muted flex h-1.5 flex-1 justify-end rounded-full">
								<div
									className={`h-full rounded-full ${bar(share.home >= share.away)}`}
									style={{ width: `${share.home}%` }}
								/>
							</div>
							<div className="bg-surface-muted flex h-1.5 flex-1 rounded-full">
								<div
									className={`h-full rounded-full ${bar(share.away >= share.home)}`}
									style={{ width: `${share.away}%` }}
								/>
							</div>
						</div>
					</li>
				);
			})}
		</ul>
	);
}

/** "Matches of the day" on the start screen; the user's fixture is highlighted. */
function MatchesOfTheDay({
	rows,
	clubId,
	loading,
}: {
	rows: {
		fixtureId: number;
		home: string;
		homeId: number;
		away: string;
		awayId: number;
		homeLeagueApiId?: number | null;
		awayLeagueApiId?: number | null;
	}[];
	clubId: number | undefined;
	loading: boolean;
}) {
	const tm = useTranslations("match");
	const tc = useTranslations("common");
	if (loading) return <p className="text-muted-foreground">{tc("loading")}</p>;
	if (rows.length === 0) return null;
	return (
		<div className="w-full">
			<h2 className="mb-1 font-bold">{tm("matchesOfTheDay")}</h2>
			<ul className="flex flex-col text-sm">
				{rows.map((m) => (
					<li
						className={`border-border grid grid-cols-[1fr_auto_1fr] items-center gap-3 border-t px-2 py-1 first:border-t-0 ${
							m.homeId === clubId || m.awayId === clubId ? "bg-highlight" : ""
						}`}
						key={m.fixtureId}
					>
						<span className="text-right">
							<LeagueBadge leagueApiId={m.homeLeagueApiId ?? null} />
							{m.home}
						</span>
						<span className="text-muted-foreground">–</span>
						<span>
							{m.away}
							<LeagueBadge leagueApiId={m.awayLeagueApiId ?? null} />
						</span>
					</li>
				))}
			</ul>
		</div>
	);
}

export function MatchScreen({ gameId }: { gameId: number }) {
	const router = useRouter();
	const t = useTranslations();
	const tm = useTranslations("match");
	const tp = useTranslations("round.playoffs");
	const tcup = useTranslations("round.cup");
	const tleague = useTranslations("career.league");
	const tl = useTranslations("labels");
	/** "<cup> — <round>" of a cup round. */
	const cupHeader = (cup: CupId, round: number) =>
		tcup("header", {
			cup: tleague(cupKeyOf(cup)),
			round: tcup(cupRoundKey(cup, round)),
		});
	/** "Play-offs: <stage>", or the play-out against relegation. */
	const playoffHeader = (stage: PlayoffStage) =>
		tp("label", { id: stage, stage: tp(`stage.${stage}`) });
	const tr = useTranslations("ranking");
	const format = useFormatter();
	const nameWithFlag = useNameWithFlag();
	const utils = api.useUtils();
	const query = api.match.view.useQuery(
		{ gameId },
		{ refetchOnWindowFocus: false, staleTime: Number.POSITIVE_INFINITY },
	);
	const start = api.match.start.useMutation();
	const advance = api.match.advance.useMutation();
	const change = api.match.change.useMutation();
	const finish = api.match.finish.useMutation();
	const exit = api.match.exit.useMutation();

	const view = query.data ?? null;
	// Start screen only: the fixtures of the step (the user's league, or the cup round).
	const day = api.game.roundScreen.useQuery(
		{ gameId },
		{ enabled: query.isSuccess && !view },
	);
	// Start screen only: who of the saved lineup cannot play. Never from the cache: the user comes
	// back here right after repairing it.
	const lineup = api.game.lineupProblems.useQuery(
		{ gameId },
		{
			enabled: query.isSuccess && !view && typeof day.data?.clubId === "number",
			gcTime: 0,
			retry: false,
			staleTime: 0,
		},
	);
	// Start screen only: the draw of the cup round, while the user has not seen it.
	const drawWindow = useDrawWindow(gameId, day.data?.clubId ?? -1);
	const [playing, setPlaying] = useState(false);
	const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
	/** Injury that stopped the clock (translated at render, so it follows the language). */
	const [notice, setNotice] = useState<{
		player: string | null;
		minute: number;
	} | null>(null);
	/** The raw error (translated at render) and the text for an error without a code. */
	const [error, setError] = useState<{
		cause: unknown;
		fallback: ErrorKey;
	} | null>(null);
	const errorMessage = error ? errorText(t, error.cause, error.fallback) : null;
	const [confirmExit, setConfirmExit] = useState(false);
	/** Potwierdź pressed: disables both buttons until exit fails (double click guard). */
	const [exitStarted, setExitStarted] = useState(false);
	const [outId, setOutId] = useState("");
	const [inId, setInId] = useState("");
	const [formation, setFormation] = useState<FormationId>("4-4-2");
	const [style, setStyle] = useState<Style>("balanced");

	const viewRef = useRef<MatchView | null>(null);
	viewRef.current = view;
	const inflight = useRef(false);
	/** Exit confirmed: no further ticks may start. */
	const exiting = useRef(false);
	/** "Do końca" pressed while a tick was in flight: run it when the tick returns. */
	const pendingToEnd = useRef(false);
	/** Finish or exit succeeded: the buttons stay blocked until the screen unmounts. */
	const [leaving, setLeaving] = useState(false);
	/** Finish or exit succeeded: the cached view is dropped once the screen is gone. */
	const left = useRef(false);
	const mounted = useRef(false);
	/**
	 * Drops the cached match view after a successful finish/exit once the screen is gone, so /mecz
	 * opens on the next match (the view stays on screen until the navigation is done).
	 */
	const dropLeftView = useRef(() => {});
	dropLeftView.current = () => {
		if (left.current && !mounted.current) {
			utils.match.view.setData({ gameId }, null);
		}
	};
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			dropLeftView.current();
		};
	}, []);
	const seenInjuries = useRef<Set<string> | null>(null);
	/** Shootout kicks shown so far; starts over when the screen is opened again. */
	const [revealed, setRevealed] = useState(0);
	const shootout = shootoutReveal(view?.penalties?.kicks ?? [], revealed);
	/** The match is over and shown to its last kick. */
	const ended = Boolean(view?.finished) && shootout.done;
	useMatchSounds(
		view,
		view?.penalties?.kicks.slice(0, shootout.shown) ?? [],
		ended,
	);

	const publish = useCallback(
		(v: MatchView) => {
			utils.match.view.setData({ gameId }, v);
		},
		[utils, gameId],
	);

	// Auto-pause when a player of the user's club is injured (events seen on load do not count).
	useEffect(() => {
		if (!view) return;
		const injuries = view.events.filter(
			(e) => e.kind === "injury" && e.side === view.userSide,
		);
		const keys = injuries.map((e) => `${e.minute}-${e.playerId}`);
		if (seenInjuries.current === null) {
			seenInjuries.current = new Set(keys);
			return;
		}
		const fresh = injuries.filter(
			(e) => !seenInjuries.current?.has(`${e.minute}-${e.playerId}`),
		);
		for (const k of keys) seenInjuries.current.add(k);
		const first = fresh[0];
		if (first && !view.finished) {
			setPlaying(false);
			setNotice({ player: first.playerName ?? null, minute: first.minute });
		}
	}, [view]);

	const userTactic = view?.userSide ? view[view.userSide].tactic : null;
	const tacticFormation = userTactic?.formation;
	const tacticStyle = userTactic?.style;
	useEffect(() => {
		if (tacticFormation) setFormation(tacticFormation);
		if (tacticStyle) setStyle(tacticStyle);
	}, [tacticFormation, tacticStyle]);

	/** One tick to `toMinute`, or with `toEnd` to the end of the match, shootout included. */
	const run = useCallback(
		async (toMinute: number, toEnd = false) => {
			if (exiting.current) return;
			if (inflight.current) {
				if (toEnd) pendingToEnd.current = true;
				return;
			}
			inflight.current = true;
			setError(null);
			try {
				const next = await advance.mutateAsync({ gameId, toMinute });
				publish(next);
				if (toEnd) setRevealed(next.penalties?.kicks.length ?? 0);
			} catch (e) {
				setPlaying(false);
				setError({ cause: e, fallback: "advanceFailed" });
			} finally {
				inflight.current = false;
				const pending = pendingToEnd.current;
				pendingToEnd.current = false;
				if (pending) void runRef.current(EXTRA_TIME_END, true);
			}
		},
		[advance, gameId, publish],
	);
	const runRef = useRef(run);
	runRef.current = run;

	// The playback: a minute per tick while the match runs, then (clock stopped) a shootout kick.
	useEffect(() => {
		if (!playing) return;
		const t = setInterval(() => {
			const v = viewRef.current;
			if (exiting.current || !v) return;
			if (!v.finished) {
				void runRef.current(v.minute + 1);
				return;
			}
			const kicks = v.penalties?.kicks.length ?? 0;
			setRevealed((n) => Math.min(n + 1, kicks));
		}, 1000 / speed);
		return () => clearInterval(t);
	}, [playing, speed]);

	useEffect(() => {
		if (ended) setPlaying(false);
	}, [ended]);

	const onStart = async () => {
		setError(null);
		setRevealed(0);
		try {
			publish(await start.mutateAsync({ gameId }));
		} catch (e) {
			setError({ cause: e, fallback: "startFailed" });
			// Players may have asked to leave since the screen was read: show the way to them.
			void day.refetch();
			void lineup.refetch();
		}
	};

	/** Sends finish/exit; on success marks the screen as left (and drops the view when it is gone). */
	const sendLeave = async (send: () => Promise<unknown>) => {
		await send();
		left.current = true;
		setLeaving(true);
		// Unmounted during the request (e.g. "back to the round"): the cleanup already ran.
		dropLeftView.current();
	};
	const leaveSteps = (send: () => Promise<unknown>) => ({
		send: () => sendLeave(send),
		resetRound: () => {
			void utils.game.inboxUnread.invalidate();
			return utils.game.roundScreen.reset();
		},
		navigate: () => router.push(`/game/${gameId}`),
	});

	const onFinish = async () => {
		setError(null);
		try {
			await leaveMatch(leaveSteps(() => finish.mutateAsync({ gameId })));
		} catch (e) {
			setError({ cause: e, fallback: "finishFailed" });
		}
	};

	const onExit = async () => {
		setError(null);
		setExitStarted(true);
		exiting.current = true;
		setPlaying(false);
		pendingToEnd.current = false;
		try {
			const outcome = await leaveMatch({
				waitIdle: () =>
					waitUntilIdle(() => inflight.current, {
						timeoutMs: EXIT_TICK_TIMEOUT_MS,
					}),
				...leaveSteps(() => exit.mutateAsync({ gameId })),
			});
			if (outcome === "tickTimeout") {
				exiting.current = false;
				setExitStarted(false);
				setConfirmExit(false);
				setError({ cause: null, fallback: "exitTickTimeout" });
			}
		} catch (e) {
			exiting.current = false;
			setExitStarted(false);
			setConfirmExit(false);
			setError({ cause: e, fallback: "exitFailed" });
		}
	};

	const onChange = async (
		c:
			| { kind: "sub"; out: number; in: number }
			| { kind: "tactic"; formation: FormationId; style: Style },
	) => {
		setError(null);
		try {
			publish(await change.mutateAsync({ gameId, change: c }));
			if (c.kind === "sub") {
				setOutId("");
				setInId("");
				setNotice(null);
			}
		} catch (e) {
			setError({ cause: e, fallback: "changeFailed" });
		}
	};

	if (query.isLoading) {
		return <p className="text-muted-foreground">{t("common.loading")}</p>;
	}
	if (query.error) {
		return <p className="text-danger">{errorText(t, query.error)}</p>;
	}

	if (!view) {
		const problems = lineup.data?.problems ?? [];
		const errorCode = error ? appErrorOf(error.cause)?.code : undefined;
		const skladHint =
			errorCode === "savedLineupInvalid" || errorCode === "playerUnavailable";
		const screen = day.data;
		const startBlocked =
			start.isPending ||
			day.isFetching ||
			!screen ||
			lineup.isFetching ||
			problems.length > 0;
		const dayRows = !screen
			? []
			: CALENDAR.isLeaguePosition(screen.step, screen.country)
				? screen.currentRoundFixtures.map((f) => ({
						fixtureId: f.fixtureId,
						home: f.home.name,
						homeId: f.home.clubId,
						away: f.away.name,
						awayId: f.away.clubId,
					}))
				: (screen.cup?.fixtures ?? []).map((f) => ({
						fixtureId: f.fixtureId,
						home: f.home,
						homeId: f.homeClubId,
						away: f.away,
						awayId: f.awayClubId,
						homeLeagueApiId: f.homeLeagueApiId,
						awayLeagueApiId: f.awayLeagueApiId,
					}));
		const cup = screen?.cup;
		const pendingDraw =
			cup?.drawPending && cup.round !== null
				? {
						cup: cup.cup,
						round: cup.round,
						matches:
							cup.rounds.find((r) => r.round === cup.round)?.matches ?? [],
					}
				: null;
		return (
			<Panel
				bodyClassName="flex flex-col items-start gap-3"
				className="mx-auto w-full max-w-4xl lg:max-h-full lg:overflow-y-auto"
				padding="xl"
			>
				<h1 className="text-2xl font-extrabold">
					{screen?.cup && screen.cup.round !== null
						? cupHeader(screen.cup.cup, screen.cup.round)
						: screen?.playoffs?.stage
							? playoffHeader(screen.playoffs.stage)
							: tm("title")}
				</h1>
				{drawWindow.element}
				{pendingDraw ? (
					<DrawPrompt draw={pendingDraw} drawWindow={drawWindow} />
				) : (
					<>
						<p>{tm("noMatch")}</p>
						{problems.length > 0 ? (
							<div className="flex flex-col items-start gap-2" role="alert">
								<ul className="text-danger">
									{problems.map((p) => (
										<li key={String(p.params?.name)}>{errorText(t, p)}</li>
									))}
								</ul>
								<Link
									className={buttonClass("primary", "sm")}
									href={`/game/${gameId}/sklad`}
								>
									{tm("goToLineup")}
								</Link>
							</div>
						) : null}
						{/* Disabled until the transfer window is known: starting would close it. */}
						<TransferStartGate
							disabled={startBlocked}
							gameId={gameId}
							label={tm("startMatch")}
							open={screen?.transferWindow ?? null}
							size="sm"
						>
							{(label) => (
								<Button
									disabled={startBlocked}
									onClick={() => void onStart()}
									size="sm"
									type="button"
									variant={problems.length > 0 ? "secondary" : "primary"}
								>
									{label}
								</Button>
							)}
						</TransferStartGate>
					</>
				)}
				{day.error ? (
					<div className="flex flex-col items-start gap-2">
						<p className="text-danger">{errorText(t, day.error)}</p>
						<Button
							disabled={day.isFetching}
							onClick={() => void day.refetch()}
							size="sm"
							variant="secondary"
						>
							{t("common.retry")}
						</Button>
					</div>
				) : (
					<MatchesOfTheDay
						clubId={day.data?.clubId ?? undefined}
						loading={day.isLoading}
						rows={dayRows}
					/>
				)}
				{errorMessage &&
				!(errorCode === "playerUnavailable" && problems.length > 0) ? (
					<p className="text-danger">
						{errorMessage}
						{skladHint ? (
							<>
								{" "}
								<Link
									className="text-link underline"
									href={`/game/${gameId}/sklad`}
								>
									{tm("goToLineup")}
								</Link>
							</>
						) : null}
					</p>
				) : null}
			</Panel>
		);
	}

	const user = view.userSide ? view[view.userSide] : null;
	const formationPreview = view.formationPreview?.[formation] ?? null;
	// Strength per formation with the players on the pitch now; delta = (attack + defense) vs the
	// current formation.
	const strengthOf = (f: FormationId) => view.formationStrength?.[f] ?? null;
	const currentStrength = user ? strengthOf(user.tactic.formation) : null;
	const strengthDelta = (f: FormationId): number | null => {
		const s = strengthOf(f);
		return s && currentStrength
			? s.attack + s.defense - currentStrength.attack - currentStrength.defense
			: null;
	};
	const strengthLabel = (f: FormationId): string | null => {
		const s = strengthOf(f);
		return s
			? tm("formationStrength", {
					attack: format.number(s.attack, ONE_DECIMAL),
					defense: format.number(s.defense, ONE_DECIMAL),
				})
			: null;
	};
	const selectedDelta = strengthDelta(formation);
	const selectedStrength = strengthLabel(formation);
	// Substitution lists: "off" by live fitness (two suggestions on top), "on" by the slot's role.
	const offCandidates = (user?.slots ?? []).flatMap((s) =>
		s.player
			? [
					{
						playerId: s.player.playerId,
						fitness: s.player.fitness,
						rating: s.rating,
						sentOff: s.player.cards.red !== null,
						cameOn: s.player.cameOn,
						player: s.player,
					},
				]
			: [],
	);
	const offEntries = offList(offCandidates, user?.vacancies ?? []);
	const offLabel = (o: (typeof offCandidates)[number]): string =>
		joinParts([
			nameWithFlag(o.player.name, o.player.nationality),
			tl(`position.${o.player.position}`),
			`${Math.round(o.fitness)}%`,
			o.rating?.toFixed(1),
			cardMarks(o.player),
			yellowMark(tm, o.player),
		]);
	type OffEntryOf = (typeof offEntries.all)[number];
	const offValue = (o: OffEntryOf): number =>
		o.kind === "injured" ? o.playerId : o.candidate.playerId;
	const offKey = (group: string, o: OffEntryOf): string =>
		`${group}-${o.kind}-${offValue(o)}`;
	/** An injured player has left the pitch already: his nationality comes from that list. */
	const injuredText = (playerId: number): string => {
		const name =
			view.events.find((e) => e.kind === "injury" && e.playerId === playerId)
				?.playerName ?? tm("playerFallback");
		const nationality =
			user?.left.find((p) => p.playerId === playerId)?.nationality ?? null;
		return `${nameWithFlag(name, nationality)} ${tm("injured")}`;
	};
	const offText = (o: OffEntryOf): string =>
		o.kind === "injured" ? injuredText(o.playerId) : offLabel(o.candidate);
	const outRole =
		user?.slots.find((s) => s.player && String(s.player.playerId) === outId)
			?.role ?? user?.slots.find((s) => s.player === null)?.role;
	const onList = outRole
		? onOptions(user?.bench ?? [], outRole)
		: [...(user?.bench ?? [])]
				.sort((a, b) => b.overall - a.overall || a.playerId - b.playerId)
				.map((player) => ({
					player,
					expectedPct: Math.round(player.fitness),
				}));
	// An open exit confirmation freezes the match controls (Do końca, subs, tactic).
	const busy =
		advance.isPending ||
		change.isPending ||
		finish.isPending ||
		exit.isPending ||
		leaving ||
		confirmExit;
	const nameOf = (side: "home" | "away" | null) =>
		side ? view[side].name : "";
	const events = revealedEvents(view.events, shootout.shown);
	const best = bestRating([...ratingsOf(view.home), ...ratingsOf(view.away)]);

	const others = (
		<Panel>
			{view.others.length === 0 ? (
				<p className="text-muted-foreground">{tm("noOthers")}</p>
			) : null}
			<ul className="flex flex-col">
				{view.others.map((m) => (
					<li
						className="border-border grid grid-cols-[1fr_auto_1fr] items-center gap-3 border-t py-1.5 first:border-t-0"
						key={m.fixtureId}
					>
						<span className="text-right">{m.home.name}</span>
						<span className="font-bold tabular-nums">
							{m.homeGoals} : {m.awayGoals}
						</span>
						<span>{m.away.name}</span>
						{m.extraTime || m.penalties ? (
							<span className="text-warning col-span-3 text-center text-xs">
								{[
									m.extraTime ? tp("aet") : null,
									m.penalties ? tp("pens", m.penalties) : null,
								]
									.filter((x) => x !== null)
									.join(", ")}
							</span>
						) : null}
					</li>
				))}
			</ul>
		</Panel>
	);
	return (
		<div className="flex w-full flex-col gap-3 lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-4 lg:grid-rows-1 lg:gap-3">
			<div className="flex flex-col gap-3 lg:col-span-1 lg:min-h-0">
				<Panel padding="lg">
					<div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-center">
						<div className="text-xl font-bold">
							<LeagueBadge leagueApiId={view.cup?.homeLeagueApiId ?? null} />
							{view.home.name}
						</div>
						<div>
							<div className="text-4xl font-extrabold tabular-nums">
								{view.score.home} : {view.score.away}
							</div>
							<div className="text-muted-foreground tabular-nums">
								{ended ? tm("ended") : `${view.minute}'`}
							</div>
							{view.minute > FULL_TIME ? (
								<div className="text-warning text-sm">{tm("extraTime")}</div>
							) : null}
							{shootout.total > 0 ? (
								<div className="text-warning font-bold tabular-nums">
									{tm("penalties", shootout.score)}
								</div>
							) : null}
							{view.aggregate ? (
								<div className="text-muted-foreground text-sm tabular-nums">
									{tm("aggregate", view.aggregate)}
								</div>
							) : null}
							{view.cup ? (
								<div className="text-muted-foreground text-sm">
									{cupHeader(view.cup.cup, view.cup.round)}
								</div>
							) : null}
							{view.playoffStage ? (
								<div className="text-muted-foreground text-sm">
									{playoffHeader(view.playoffStage)}
								</div>
							) : null}
							{view.neutral ? (
								<div className="text-muted-foreground text-sm">
									{tm("neutral")}
								</div>
							) : null}
						</div>
						<div className="text-xl font-bold">
							{view.away.name}
							<LeagueBadge leagueApiId={view.cup?.awayLeagueApiId ?? null} />
						</div>
					</div>
					{ended && view.pointsPreview !== null ? (
						<p
							className={`mt-2 text-center font-bold tabular-nums ${deltaClass(view.pointsPreview)}`}
						>
							{tr("preview", {
								delta: format.number(
									view.pointsPreview,
									deltaFormat(view.pointsPreview),
								),
							})}
						</p>
					) : null}
					<div className="mt-4 flex flex-wrap items-center justify-center gap-2">
						{ended ? (
							<Button
								disabled={finish.isPending || leaving}
								onClick={() => void onFinish()}
								size="sm"
								type="button"
							>
								{view.playoff ? tm("finishStage") : tm("finishRound")}
							</Button>
						) : (
							<>
								<Button
									disabled={start.isPending || confirmExit}
									onClick={() => {
										setNotice(null);
										setPlaying((p) => !p);
									}}
									size="sm"
									type="button"
									variant={playing ? "secondary" : "primary"}
								>
									{playing
										? tm("pause")
										: view.minute === 0
											? tm("kickOff")
											: tm("resume")}
								</Button>
								{SPEEDS.map((s) => (
									<Button
										key={s}
										onClick={() => setSpeed(s)}
										size="sm"
										type="button"
										variant={speed === s ? "primary" : "secondary"}
									>
										×{s}
									</Button>
								))}
								<Button
									disabled={advance.isPending || confirmExit}
									onClick={() => {
										setPlaying(false);
										setNotice(null);
										// In the shootout there is no minute left: only the kicks.
										if (view.finished) setRevealed(shootout.total);
										else void run(EXTRA_TIME_END, true);
									}}
									size="sm"
									type="button"
									variant="secondary"
								>
									{tm("toEnd")}
								</Button>
								{confirmExit ? (
									<span className="text-warning flex flex-wrap items-center gap-2 text-sm">
										{tm("exitConfirm")}
										<Button
											disabled={exitStarted || leaving}
											onClick={() => void onExit()}
											size="sm"
											type="button"
										>
											{tm("confirm")}
										</Button>
										<Button
											disabled={exitStarted || leaving}
											onClick={() => setConfirmExit(false)}
											size="sm"
											type="button"
											variant="secondary"
										>
											{tm("cancel")}
										</Button>
									</span>
								) : (
									<Button
										disabled={busy}
										onClick={() => {
											setPlaying(false);
											setNotice(null);
											setConfirmExit(true);
										}}
										size="sm"
										type="button"
										variant="secondary"
									>
										{tm("exit")}
									</Button>
								)}
							</>
						)}
					</div>
					{notice ? (
						<p className="text-warning mt-3 text-center">
							{tm("injuryNotice", {
								player: notice.player ?? tm("playerFallback"),
								minute: notice.minute,
							})}
						</p>
					) : null}
					{errorMessage ? (
						<p className="text-danger mt-3 text-center">{errorMessage}</p>
					) : null}
				</Panel>
				<Panel className="min-h-0 lg:flex-1 lg:overflow-y-auto">
					{events.length === 0 ? (
						<p className="text-muted-foreground">{tm("noEvents")}</p>
					) : (
						<ul className="flex flex-col">
							{events.map((e, i) => (
								<li
									className="border-border flex items-center gap-3 border-t py-1.5 first:border-t-0"
									// biome-ignore lint/suspicious/noArrayIndexKey: events have no unique id
									key={i}
								>
									<span className="text-muted-foreground w-10 text-right tabular-nums">
										{e.minute}'
									</span>
									<span className="flex w-8 justify-center">
										<EventIcon
											kind={e.kind}
											outcome={e.outcome}
											penalty={e.penalty}
											scored={e.scored}
										/>
									</span>
									<span>{eventText(tm, tl, e, nameOf(e.side))}</span>
								</li>
							))}
						</ul>
					)}
				</Panel>
			</div>
			<div className="flex flex-col gap-3 lg:col-span-2 lg:min-h-0 lg:overflow-y-auto">
				{user && !view.finished ? (
					<div className="bg-surface-muted flex flex-col gap-3 rounded-lg p-4">
						<div className="flex flex-wrap items-end gap-3">
							<label className="text-muted-foreground flex flex-col gap-1 text-sm">
								{tm("subOut")}
								<select
									className={selectClass}
									onChange={(e) => setOutId(e.target.value)}
									value={outId}
								>
									<option value="">—</option>
									{offEntries.suggestions.length > 0 ? (
										<optgroup label={tm("suggested")}>
											{offEntries.suggestions.map((o) => (
												<option key={offKey("s", o)} value={offValue(o)}>
													{offText(o)}
												</option>
											))}
										</optgroup>
									) : null}
									{offEntries.all.map((o) => (
										<option key={offKey("a", o)} value={offValue(o)}>
											{offText(o)}
										</option>
									))}
								</select>
							</label>
							<label className="text-muted-foreground flex flex-col gap-1 text-sm">
								{tm("subIn")}
								<select
									className={selectClass}
									onChange={(e) => setInId(e.target.value)}
									value={inId}
								>
									<option value="">—</option>
									{onList.map((o) => (
										<option key={o.player.playerId} value={o.player.playerId}>
											{joinParts([
												nameWithFlag(o.player.name, o.player.nationality),
												tl(`position.${o.player.position}`),
												tm("expectedPct", { pct: o.expectedPct }),
												`${Math.round(o.player.fitness)}%`,
												cardMarks(o.player),
												yellowMark(tm, o.player),
											])}
										</option>
									))}
								</select>
							</label>
							<Button
								disabled={
									busy || outId === "" || inId === "" || user.subsLeft <= 0
								}
								onClick={() =>
									void onChange({
										kind: "sub",
										out: Number(outId),
										in: Number(inId),
									})
								}
								size="sm"
								type="button"
							>
								{tm("substitute")}
							</Button>
							<span className="text-muted-foreground text-sm">
								{tm("subsLeft", { n: user.subsLeft })}
							</span>
						</div>
						<div className="flex flex-wrap items-end gap-3">
							<label className="text-muted-foreground flex flex-col gap-1 text-sm">
								{tm("formation")}
								<select
									className={selectClass}
									onChange={(e) => {
										if (isFormation(e.target.value))
											setFormation(e.target.value);
									}}
									value={formation}
								>
									{FORMATION_IDS.map((f) => {
										const label = strengthLabel(f);
										const delta = strengthDelta(f);
										return (
											<option key={f} value={f}>
												{[
													f,
													label,
													f === user.tactic.formation
														? `(${tm("formationCurrent")})`
														: delta !== null
															? `(${format.number(delta, effectFormat)})`
															: null,
												]
													.filter(Boolean)
													.join(" · ")}
											</option>
										);
									})}
								</select>
							</label>
							{selectedStrength ? (
								<span className="flex flex-col pb-1 text-sm tabular-nums">
									<span>{selectedStrength}</span>
									{selectedDelta !== null &&
									formation !== user.tactic.formation ? (
										<span className={deltaClass(selectedDelta)}>
											{tm("formationDelta", {
												delta: format.number(selectedDelta, effectFormat),
											})}
										</span>
									) : null}
								</span>
							) : null}
							<label className="text-muted-foreground flex flex-col gap-1 text-sm">
								{tm("style")}
								<select
									className={selectClass}
									onChange={(e) => {
										if (isStyle(e.target.value)) setStyle(e.target.value);
									}}
									value={style}
								>
									{STYLE_IDS.map((id) => (
										<option key={id} value={id}>
											{tl(`style.${id}`)}
										</option>
									))}
								</select>
							</label>
							<Button
								disabled={busy}
								onClick={() =>
									void onChange({ kind: "tactic", formation, style })
								}
								size="sm"
								type="button"
								variant="secondary"
							>
								{tm("applyTactic")}
							</Button>
						</div>
						{formationPreview && formation !== user.tactic.formation ? (
							<div className="flex flex-col gap-1">
								<span className="text-muted-foreground text-xs">
									{tm("tacticPreview", { formation })}
								</span>
								<PitchView
									className="mx-auto w-full max-w-xs"
									formation={formation}
									renderSlot={(i, role) => {
										const id = formationPreview[i] ?? null;
										const p =
											id === null
												? null
												: (user.slots.find((s) => s.player?.playerId === id)
														?.player ?? null);
										return (
											<PlayerIcon
												label={p ? p.overall : "—"}
												name={p?.name ?? null}
												role={tl(`role.${role}`)}
												size="sm"
											/>
										);
									}}
									size="sm"
								/>
							</div>
						) : null}
						<p className="text-muted-foreground text-xs">
							{tm("changesHint", { minute: view.minute })}
						</p>
					</div>
				) : null}

				{/* Side by side only when both tables fit with readable names. */}
				<div className="@container">
					<div className="grid gap-2 @2xl:grid-cols-2">
						<Pitch
							best={best}
							gameId={playing && !ended ? undefined : gameId}
							side={view.home}
							title={view.neutral ? null : tm("home")}
						/>
						<Pitch
							best={best}
							gameId={playing && !ended ? undefined : gameId}
							side={view.away}
							title={view.neutral ? null : tm("away")}
						/>
					</div>
				</div>
			</div>
			<Tabs
				className="lg:col-span-1 lg:min-h-0"
				panelClassName="lg:flex-1 lg:overflow-y-auto"
				tabs={[
					{ id: "others", label: tm("tab.others"), content: others },
					{
						id: "table",
						label: tm("tab.table"),
						content: (
							<Panel>
								<LeagueTable
									rows={view.table}
									userClubId={user?.clubId ?? 0}
									variant="live"
									zones={view.zones}
								/>
							</Panel>
						),
					},
					{
						id: "stats",
						label: tm("tab.stats"),
						content: (
							<Panel>
								<div className="mb-3 grid grid-cols-2 text-sm font-bold">
									<span>{view.home.name}</span>
									<span className="text-right">{view.away.name}</span>
								</div>
								<StatsTable away={view.away.stats} home={view.home.stats} />
							</Panel>
						),
					},
				]}
			/>
		</div>
	);
}
