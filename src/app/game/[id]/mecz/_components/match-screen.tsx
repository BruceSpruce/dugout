"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import { EXTRA_TIME_END, FULL_TIME } from "~/engine/live-match";
import { FORMATIONS, type FormationId, type Style } from "~/engine/tactics";
import { appErrorOf, type ErrorKey, errorText } from "~/i18n/error-text";
import { cupRoundKey, isStyle, STYLE_IDS } from "~/i18n/labels";
import { offOptions, offSuggestions, onOptions } from "~/server/game/sub-hints";
import { api, type RouterOutputs } from "~/trpc/react";
import { LeagueTable } from "../../_components/league-table";
import { deltaClass, deltaFormat } from "../../_components/points-format";
import { ratingClass } from "../../_components/rating";
import { barShares, bestRating } from "./rating";
import { revealedEvents, shootoutReveal } from "./shootout";

type MatchView = NonNullable<RouterOutputs["match"]["view"]>;
type ViewEvent = MatchView["events"][number];
type ViewSide = MatchView["home"];
type SideStats = ViewSide["stats"];

const FORMATION_IDS = Object.keys(FORMATIONS) as FormationId[];
const SPEEDS = [1, 2, 4] as const;

const TABS = ["feed", "stats", "lineups", "others", "table"] as const;
type Tab = (typeof TABS)[number];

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
	"rounded bg-[#071a0e] px-2 py-1 text-sm text-white ring-1 ring-white/20 disabled:opacity-50";
const btn =
	"rounded bg-white/15 px-3 py-1.5 text-sm font-semibold hover:bg-white/25 disabled:opacity-50";
const btnActive =
	"rounded bg-green-500 px-3 py-1.5 text-sm font-bold text-[#071a0e]";

function EventIcon({
	kind,
	scored,
	outcome,
	penalty,
}: Pick<ViewEvent, "kind" | "scored" | "outcome" | "penalty">) {
	const t = useTranslations("match");
	switch (kind) {
		case "goal":
			return <span className="font-bold text-white">{t("goalIcon")}</span>;
		case "shot":
			if (penalty) return <span className="font-bold text-red-400">✕</span>;
			return (
				<span
					className={
						outcome === "saved" ? "text-sky-300" : "text-green-200 opacity-70"
					}
				>
					{outcome === "saved" ? "◉" : "○"}
				</span>
			);
		case "error":
			return <span className="font-bold text-orange-400">!</span>;
		case "yellow":
			return <span className="inline-block h-3.5 w-2.5 bg-yellow-400" />;
		case "second-yellow":
			return (
				<span className="inline-flex gap-0.5">
					<span className="inline-block h-3.5 w-2.5 bg-yellow-400" />
					<span className="inline-block h-3.5 w-2.5 bg-red-500" />
				</span>
			);
		case "red":
			return <span className="inline-block h-3.5 w-2.5 bg-red-500" />;
		case "injury":
			return <span className="font-bold text-red-400">+</span>;
		case "sub":
			return <span className="font-bold text-green-300">⇄</span>;
		case "tactic":
			return <span className="font-bold text-green-300">T</span>;
		case "penalty":
			return scored ? (
				<span className="font-bold text-green-400">●</span>
			) : (
				<span className="font-bold text-red-400">✕</span>
			);
		default:
			return <span className="text-green-200">|</span>;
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
			className={`inline-flex h-5 min-w-8 items-center justify-center rounded-sm px-1 text-xs font-bold text-white tabular-nums ${ratingClass(rating, rating !== null && rating === best)}`}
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

/** Short statistics line of a player under his name. */
function PlayerLine({
	stats,
}: {
	stats: NonNullable<ViewSide["slots"][number]["stats"]>;
}) {
	const t = useTranslations("match");
	return (
		<span className="block text-xs text-green-200">
			{[
				stats.goals > 0 ? t("playerGoals", { n: stats.goals }) : null,
				stats.assists > 0 ? t("playerAssists", { n: stats.assists }) : null,
				t("playerLine", stats),
			]
				.filter((x) => x !== null)
				.join(" · ")}
		</span>
	);
}

/** Every rating of the match so far: players on the pitch and those who left it. */
const ratingsOf = (side: ViewSide): (number | null)[] => [
	...side.slots.map((s) => s.rating),
	...side.left.map((p) => p.rating),
];

/** `title` = "home"/"away" label; null on a neutral pitch. */
function Pitch({
	side,
	title,
	best,
}: {
	side: ViewSide;
	title: string | null;
	best: number | null;
}) {
	const t = useTranslations("match");
	const tl = useTranslations("labels");
	return (
		<div className="rounded-lg bg-white/10 p-3">
			<h3 className="mb-1 font-bold">
				{title ? `${title}: ` : null}
				{side.name}{" "}
				<span className="font-normal text-green-200">
					({side.tactic.formation}, {styleLabel(tl, side.tactic.style)})
				</span>
			</h3>
			<ul className="text-sm">
				{side.slots.map((s, i) => (
					<li
						className="flex items-center justify-between gap-2 border-t border-white/10 py-0.5 first:border-t-0"
						// biome-ignore lint/suspicious/noArrayIndexKey: positional formation slots
						key={i}
					>
						<span className="flex items-start">
							<span className="mr-2 inline-block w-8 shrink-0 text-green-200">
								{tl(`role.${s.role}`)}
							</span>
							{s.player ? (
								<span>
									{s.player.name}
									{cardMarks(s.player) ? ` ${cardMarks(s.player)}` : ""}
									{s.stats ? <PlayerLine stats={s.stats} /> : null}
								</span>
							) : (
								<span className="text-red-300">{t("emptySlot")}</span>
							)}
						</span>
						<span className="flex shrink-0 items-center gap-2">
							<span className="text-green-100 tabular-nums">
								{s.condition !== null ? `${Math.round(s.condition)}%` : ""}
							</span>
							{s.player ? <RatingBox best={best} rating={s.rating} /> : null}
						</span>
					</li>
				))}
			</ul>
			{side.left.length > 0 ? (
				<>
					<div className="mt-2 text-xs text-green-200">{t("left")}</div>
					<ul className="text-sm">
						{side.left.map((p) => (
							<li
								className="flex items-center justify-between gap-2 py-0.5 text-green-100"
								key={p.playerId}
							>
								<span>
									{p.name}
									<PlayerLine stats={p.stats} />
								</span>
								<RatingBox best={best} rating={p.rating} />
							</li>
						))}
					</ul>
				</>
			) : null}
			<div className="mt-2 text-xs text-green-200">{t("bench")}</div>
			<ul className="text-sm">
				{side.bench.map((p) => (
					<li className="flex justify-between gap-2" key={p.playerId}>
						<span>{p.name}</span>
						<span className="text-green-100 tabular-nums">
							{tl(`position.${p.position}`)}
						</span>
					</li>
				))}
			</ul>
		</div>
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
	const bar = (lead: boolean) => (lead ? "bg-green-400" : "bg-white/40");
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
							<span className="text-center text-green-200">
								{t(`stat.${key}`)}
							</span>
							<span className="text-right font-bold tabular-nums">
								{shown(key, a)}
							</span>
						</div>
						<div className="mt-1 flex gap-1">
							<div className="flex h-1.5 flex-1 justify-end rounded-full bg-white/10">
								<div
									className={`h-full rounded-full ${bar(share.home >= share.away)}`}
									style={{ width: `${share.home}%` }}
								/>
							</div>
							<div className="flex h-1.5 flex-1 rounded-full bg-white/10">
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

export function MatchScreen({ gameId }: { gameId: number }) {
	const router = useRouter();
	const t = useTranslations();
	const tm = useTranslations("match");
	const tp = useTranslations("round.playoffs");
	const tcup = useTranslations("round.cup");
	const tl = useTranslations("labels");
	const tr = useTranslations("ranking");
	const format = useFormatter();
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
	const [tab, setTab] = useState<Tab>("feed");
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
	const seenInjuries = useRef<Set<string> | null>(null);
	/** Shootout kicks shown so far; starts over when the screen is opened again. */
	const [revealed, setRevealed] = useState(0);
	const shootout = shootoutReveal(view?.penalties?.kicks ?? [], revealed);
	/** The match is over and shown to its last kick. */
	const ended = Boolean(view?.finished) && shootout.done;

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
			setTab("lineups");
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
		}
	};

	const onFinish = async () => {
		setError(null);
		try {
			await finish.mutateAsync({ gameId });
			utils.match.view.setData({ gameId }, null);
			router.push(`/game/${gameId}`);
			router.refresh();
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
			while (inflight.current) {
				await new Promise((r) => setTimeout(r, 50));
			}
			await exit.mutateAsync({ gameId });
			utils.match.view.setData({ gameId }, null);
			router.push(`/game/${gameId}`);
			router.refresh();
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
		return <p className="text-green-200">{t("common.loading")}</p>;
	}
	if (query.error) {
		return <p className="text-red-300">{errorText(t, query.error)}</p>;
	}

	if (!view) {
		const errorCode = error ? appErrorOf(error.cause)?.code : undefined;
		const skladHint =
			errorCode === "savedLineupInvalid" || errorCode === "playerUnavailable";
		return (
			<section className="flex w-full max-w-4xl flex-col items-start gap-3 rounded-lg bg-white/10 p-6">
				<h1 className="text-2xl font-extrabold">{tm("title")}</h1>
				<p>{tm("noMatch")}</p>
				<button
					className={btnActive}
					disabled={start.isPending}
					onClick={() => void onStart()}
					type="button"
				>
					{tm("startMatch")}
				</button>
				{errorMessage ? (
					<p className="text-red-300">
						{errorMessage}
						{skladHint ? (
							<>
								{" "}
								<Link
									className="text-green-200 underline"
									href={`/game/${gameId}/sklad`}
								>
									{tm("goToLineup")}
								</Link>
							</>
						) : null}
					</p>
				) : null}
			</section>
		);
	}

	const user = view.userSide ? view[view.userSide] : null;
	// Substitution lists: "off" by live fitness (two suggestions on top), "on" by the slot's role.
	const offCandidates = (user?.slots ?? []).flatMap((s) =>
		s.player
			? [
					{
						playerId: s.player.playerId,
						fitness: s.player.fitness,
						rating: s.rating,
						sentOff: s.player.cards.red !== null,
						player: s.player,
					},
				]
			: [],
	);
	const offList = {
		suggestions: offSuggestions(offCandidates),
		all: offOptions(offCandidates),
	};
	const offLabel = (o: (typeof offCandidates)[number]): string =>
		joinParts([
			o.player.name,
			tl(`position.${o.player.position}`),
			`${Math.round(o.fitness)}%`,
			o.rating?.toFixed(1),
			cardMarks(o.player),
			yellowMark(tm, o.player),
		]);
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
		confirmExit;
	const nameOf = (side: "home" | "away" | null) =>
		side ? view[side].name : "";
	const events = revealedEvents(view.events, shootout.shown);
	const best = bestRating([...ratingsOf(view.home), ...ratingsOf(view.away)]);

	return (
		<div className="flex w-full max-w-4xl flex-col gap-4">
			<section className="rounded-lg bg-white/10 p-4">
				<div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-center">
					<div className="text-xl font-bold">{view.home.name}</div>
					<div>
						<div className="text-4xl font-extrabold tabular-nums">
							{view.score.home} : {view.score.away}
						</div>
						<div className="text-green-200 tabular-nums">
							{ended ? tm("ended") : `${view.minute}'`}
						</div>
						{view.minute > FULL_TIME ? (
							<div className="text-sm text-yellow-300">{tm("extraTime")}</div>
						) : null}
						{shootout.total > 0 ? (
							<div className="font-bold text-yellow-300 tabular-nums">
								{tm("penalties", shootout.score)}
							</div>
						) : null}
						{view.aggregate ? (
							<div className="text-sm text-green-100 tabular-nums">
								{tm("aggregate", view.aggregate)}
							</div>
						) : null}
						{view.cup ? (
							<div className="text-sm text-green-200">
								{tcup("header", { round: tcup(cupRoundKey(view.cup.round)) })}
							</div>
						) : null}
						{view.neutral ? (
							<div className="text-sm text-green-200">{tm("neutral")}</div>
						) : null}
					</div>
					<div className="text-xl font-bold">{view.away.name}</div>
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
						<button
							className={btnActive}
							disabled={finish.isPending}
							onClick={() => void onFinish()}
							type="button"
						>
							{view.playoff ? tm("finishStage") : tm("finishRound")}
						</button>
					) : (
						<>
							<button
								className={playing ? btn : btnActive}
								disabled={start.isPending || confirmExit}
								onClick={() => {
									setNotice(null);
									setPlaying((p) => !p);
								}}
								type="button"
							>
								{playing
									? tm("pause")
									: view.minute === 0
										? tm("kickOff")
										: tm("resume")}
							</button>
							{SPEEDS.map((s) => (
								<button
									className={speed === s ? btnActive : btn}
									key={s}
									onClick={() => setSpeed(s)}
									type="button"
								>
									×{s}
								</button>
							))}
							<button
								className={btn}
								disabled={advance.isPending || confirmExit}
								onClick={() => {
									setPlaying(false);
									setNotice(null);
									// In the shootout there is no minute left: only the kicks.
									if (view.finished) setRevealed(shootout.total);
									else void run(EXTRA_TIME_END, true);
								}}
								type="button"
							>
								{tm("toEnd")}
							</button>
							{confirmExit ? (
								<span className="flex flex-wrap items-center gap-2 text-sm text-yellow-300">
									{tm("exitConfirm")}
									<button
										className={btnActive}
										disabled={exitStarted}
										onClick={() => void onExit()}
										type="button"
									>
										{tm("confirm")}
									</button>
									<button
										className={btn}
										disabled={exitStarted}
										onClick={() => setConfirmExit(false)}
										type="button"
									>
										{tm("cancel")}
									</button>
								</span>
							) : (
								<button
									className={btn}
									disabled={busy}
									onClick={() => {
										setPlaying(false);
										setNotice(null);
										setConfirmExit(true);
									}}
									type="button"
								>
									{tm("exit")}
								</button>
							)}
						</>
					)}
				</div>
				{notice ? (
					<p className="mt-3 text-center text-yellow-300">
						{tm("injuryNotice", {
							player: notice.player ?? tm("playerFallback"),
							minute: notice.minute,
						})}
					</p>
				) : null}
				{errorMessage ? (
					<p className="mt-3 text-center text-red-300">{errorMessage}</p>
				) : null}
			</section>

			<nav className="flex gap-1 overflow-x-auto border-b border-white/20">
				{TABS.map((id) => (
					<button
						className={`shrink-0 px-4 py-2 text-sm font-semibold whitespace-nowrap ${
							tab === id
								? "border-b-2 border-green-400 text-white"
								: "text-green-200 hover:text-white"
						}`}
						key={id}
						onClick={() => setTab(id)}
						type="button"
					>
						{tm(`tab.${id}`)}
					</button>
				))}
			</nav>

			{tab === "feed" ? (
				<section className="rounded-lg bg-white/10 p-4">
					{events.length === 0 ? (
						<p className="text-green-200">{tm("noEvents")}</p>
					) : (
						<ul className="flex flex-col">
							{events.map((e, i) => (
								<li
									className="flex items-center gap-3 border-t border-white/10 py-1.5 first:border-t-0"
									// biome-ignore lint/suspicious/noArrayIndexKey: events have no unique id
									key={i}
								>
									<span className="w-10 text-right text-green-200 tabular-nums">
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
				</section>
			) : null}

			{tab === "stats" ? (
				<section className="rounded-lg bg-white/10 p-4">
					<div className="mb-3 grid grid-cols-2 text-sm font-bold">
						<span>{view.home.name}</span>
						<span className="text-right">{view.away.name}</span>
					</div>
					<StatsTable away={view.away.stats} home={view.home.stats} />
				</section>
			) : null}

			{tab === "lineups" ? (
				<section className="flex flex-col gap-4">
					{user && !view.finished ? (
						<div className="flex flex-col gap-3 rounded-lg bg-white/10 p-4">
							<div className="flex flex-wrap items-end gap-3">
								<label className="flex flex-col gap-1 text-sm text-green-200">
									{tm("subOut")}
									<select
										className={selectClass}
										onChange={(e) => setOutId(e.target.value)}
										value={outId}
									>
										<option value="">—</option>
										{offList.suggestions.length > 0 ? (
											<optgroup label={tm("suggested")}>
												{offList.suggestions.map((o) => (
													<option key={o.playerId} value={o.playerId}>
														{offLabel(o)}
													</option>
												))}
											</optgroup>
										) : null}
										{offList.all.map((o) => (
											<option key={o.playerId} value={o.playerId}>
												{offLabel(o)}
											</option>
										))}
										{user.vacancies.map((playerId) => (
											<option key={playerId} value={playerId}>
												{view.events.find(
													(e) => e.kind === "injury" && e.playerId === playerId,
												)?.playerName ?? tm("playerFallback")}{" "}
												{tm("injured")}
											</option>
										))}
									</select>
								</label>
								<label className="flex flex-col gap-1 text-sm text-green-200">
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
													o.player.name,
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
								<button
									className={btnActive}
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
									type="button"
								>
									{tm("substitute")}
								</button>
								<span className="text-sm text-green-200">
									{tm("subsLeft", { n: user.subsLeft })}
								</span>
							</div>
							<div className="flex flex-wrap items-end gap-3">
								<label className="flex flex-col gap-1 text-sm text-green-200">
									{tm("formation")}
									<select
										className={selectClass}
										onChange={(e) => {
											if (isFormation(e.target.value))
												setFormation(e.target.value);
										}}
										value={formation}
									>
										{FORMATION_IDS.map((f) => (
											<option key={f} value={f}>
												{f}
											</option>
										))}
									</select>
								</label>
								<label className="flex flex-col gap-1 text-sm text-green-200">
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
								<button
									className={btn}
									disabled={busy}
									onClick={() =>
										void onChange({ kind: "tactic", formation, style })
									}
									type="button"
								>
									{tm("applyTactic")}
								</button>
							</div>
							<p className="text-xs text-green-200">
								{tm("changesHint", { minute: view.minute })}
							</p>
						</div>
					) : null}
					<div className="grid gap-4 sm:grid-cols-2">
						<Pitch
							best={best}
							side={view.home}
							title={view.neutral ? null : tm("home")}
						/>
						<Pitch
							best={best}
							side={view.away}
							title={view.neutral ? null : tm("away")}
						/>
					</div>
				</section>
			) : null}

			{tab === "others" ? (
				<section className="rounded-lg bg-white/10 p-4">
					<ul className="flex flex-col">
						{view.others.map((m) => (
							<li
								className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 border-t border-white/10 py-1.5 first:border-t-0"
								key={m.fixtureId}
							>
								<span className="text-right">{m.home.name}</span>
								<span className="font-bold tabular-nums">
									{m.homeGoals} : {m.awayGoals}
								</span>
								<span>{m.away.name}</span>
								{m.extraTime || m.penalties ? (
									<span className="col-span-3 text-center text-xs text-yellow-300">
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
				</section>
			) : null}

			{tab === "table" ? (
				<section className="rounded-lg bg-white/10 p-4">
					<LeagueTable
						rows={view.table}
						userClubId={user?.clubId ?? 0}
						variant="live"
						zones={view.zones}
					/>
				</section>
			) : null}
		</div>
	);
}
