"use client";

// The round dashboard (`/game/[id]`): fed with the server render's data (`initialData`), then read
// from the `game.roundScreen` query, so the round actions update it by invalidation without a page
// refresh. On `lg` two columns fill the viewport (left: the round, right: tabs with the tables, each
// scrolling inside); below one column with the page scrolling.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useOptimistic, useTransition } from "react";

import { Button, buttonClass } from "~/components/ui/button";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { Panel } from "~/components/ui/panel";
import { type TabItem, Tabs } from "~/components/ui/tabs";
import { type CareerCountry, careerLeagueOf } from "~/engine/career-leagues";
import { START_SWAPS } from "~/engine/start-swap";
import { CALENDAR } from "~/engine/world-calendar";
import { errorText } from "~/i18n/error-text";
import {
	cupKeyOf,
	cupRoundKey,
	leagueKeyOf,
	leagueShortKeyOf,
} from "~/i18n/labels";
import type { CupMatchView } from "~/server/game/round-screen";
import { api, type RouterOutputs } from "~/trpc/react";
import { isStaleMatchView } from "../mecz/_components/leave";
import { BoardGoal } from "./board-goal";
import { CoachOffers } from "./coach-offers";
import { CoachRankingTable } from "./coach-ranking-table";
import { CountryTabs } from "./country-tabs";
import { isDrawnRound, pendingPairsKey } from "./cup-draw";
import { CupFinalSummary, CupMatches, FirstLeg } from "./cup-round";
import { DevelopmentPanel } from "./development-panel";
import { DrawPrompt, useDrawWindow } from "./draw-choice";
import { groupByCountry, openingLeague } from "./league-countries";
import { LeagueTable } from "./league-table";
import { LeagueTabs } from "./league-tabs";
import { playoffCards } from "./playoff-cards";
import { PlayoffCardTitle, PlayoffLadders } from "./playoff-ladders";
import { RankingStrip } from "./ranking-strip";
import { RoundResults } from "./round-results";
import { PlayStageButton, StartSeasonButton } from "./season-actions";
import { SeasonOverview } from "./season-overview";
import { TransferWindowPanel } from "./transfer-window";
import { startGate } from "./transfer-window-state";
import { UnemployedPanel } from "./unemployed-panel";

type RoundScreenData = RouterOutputs["game"]["roundScreen"];
type SeasonData = RouterOutputs["game"]["season"];
type DevelopmentData = RouterOutputs["game"]["development"];

const heading = "mb-2 text-lg font-bold";

export function RoundDashboard({
	gameId,
	competitionSeasonId,
	initialData,
	seasonData,
	developmentData,
	live,
	renderedAt,
}: {
	gameId: number;
	/** The league shown, as the server resolved it (undefined = the user's league). */
	competitionSeasonId: number | undefined;
	initialData: RoundScreenData;
	/** The finished season (from CALENDAR.SEASON_END_POSITION), null while it is played. */
	seasonData: SeasonData | null;
	developmentData: DevelopmentData | null;
	/**
	 * A match in progress: the match link says "back to the match". Without one the screen also
	 * drops a stale cached match view.
	 */
	live: boolean;
	/** Server time just before `initialData` was read; a back/forward replay keeps the old value. */
	renderedAt: number;
}) {
	const t = useTranslations("round");
	const tc = useTranslations("common");
	const tcup = useTranslations("round.cup");
	const tcw = useTranslations("coachWindow");
	const ttr = useTranslations("transfers");
	const tsw = useTranslations("startSwap");
	const to = useTranslations("offers");
	const tl = useTranslations("career.league");
	const tshort = useTranslations("career.leagueShort");
	const te = useTranslations();
	const format = useFormatter();
	const utils = api.useUtils();
	const router = useRouter();

	const input = { gameId, competitionSeasonId };
	// The newer of the server render and the cache wins: a fresh render (navigation) is painted over
	// an older cached entry of the same key (another league tab seen before), while a payload that
	// back/forward replays from the router cache never overwrites data a client action refetched.
	// Only this app's own actions change the state, so no refetch on window focus.
	const query = api.game.roundScreen.useQuery(input, {
		initialData,
		initialDataUpdatedAt: renderedAt,
		refetchOnWindowFocus: false,
	});
	const serverIsNewer = renderedAt > query.dataUpdatedAt;
	// biome-ignore lint/correctness/useExhaustiveDependencies: only new server props write the cache.
	useEffect(() => {
		if (serverIsNewer) {
			utils.game.roundScreen.setData(
				{ gameId, competitionSeasonId },
				initialData,
			);
			// New server props = a step was written: the step may have added messages.
			void utils.game.inboxUnread.invalidate();
		}
	}, [initialData]);
	const screen = serverIsNewer ? initialData : query.data;
	// No club while the user is unemployed: nothing of his to highlight.
	const userClubId = screen.clubId ?? -1;

	// An abandoned match that settle let the AI finish leaves its old view in the client cache
	// (MatchScreen reads it with staleTime Infinity). Reset removes the entry, so /mecz refetches.
	useEffect(() => {
		if (isStaleMatchView(live, utils.match.view.getData({ gameId }))) {
			void utils.match.view.reset({ gameId });
		}
	}, [live, gameId, utils]);

	const atSeasonEnd = screen.step >= CALENDAR.SEASON_END_POSITION;
	// Server data seeds only the season it was rendered for.
	const seeded = screen.seasonNo === initialData.seasonNo;
	const seasonInput = { gameId, seasonNo: screen.seasonNo };
	const seasonQuery = api.game.season.useQuery(seasonInput, {
		enabled: atSeasonEnd,
		initialData: seeded && seasonData ? seasonData : undefined,
	});
	const developmentQuery = api.game.development.useQuery(seasonInput, {
		enabled: atSeasonEnd,
		initialData: seeded && developmentData ? developmentData : undefined,
	});
	const finished = atSeasonEnd ? (seasonQuery.data ?? null) : null;
	// After a client-side step both queries start empty at the season end.
	const seasonEndLoading =
		(seasonQuery.data === undefined && !seasonQuery.error) ||
		(developmentQuery.data === undefined && !developmentQuery.error);
	const queryError =
		query.error ??
		(atSeasonEnd ? (seasonQuery.error ?? developmentQuery.error) : null);

	const { nextMatch, previousRound, previousPlayoff, playoffs, ranking, cup } =
		screen;
	/** What the user's country plays of its play-offs at this position; null while its league runs. */
	const stage = playoffs?.stage ?? null;
	/** The cup round played at this position; null at the league and play-off positions. */
	const cupRound = cup?.round ?? null;
	/** The name of a round of the screen's cup. */
	const cupRoundName = (round: number) =>
		cup ? tcup(cupRoundKey(cup.cup, round)) : "";
	const cupName = cup ? tl(cupKeyOf(cup.cup)) : "";
	// The draw window of a round, opened on demand ("See the draw" next to the match button): the
	// round of this cup position, or the upcoming round drawn one league step before it. While the user
	// has not seen the draw, DrawPrompt stands in for the opponent and the pairs.
	const drawWindow = useDrawWindow(gameId, userClubId);
	const cupRoundMatches =
		cupRound === null
			? undefined
			: cup?.rounds.find((r) => r.round === cupRound)?.matches;
	const drawPrompt =
		cup?.drawPending && cupRound !== null ? (
			<DrawPrompt
				draw={{ cup: cup.cup, round: cupRound, matches: cupRoundMatches ?? [] }}
				drawWindow={drawWindow}
			/>
		) : null;
	const watchDraw =
		cup &&
		!cup.drawPending &&
		cupRound !== null &&
		isDrawnRound(cup.cup, cupRound) &&
		cup.fixtures.length > 0 &&
		cupRoundMatches &&
		cupRoundMatches.length > 0 ? (
			<Button
				onClick={() =>
					drawWindow.watch(
						{ cup: cup.cup, round: cupRound, matches: cupRoundMatches },
						false,
					)
				}
				type="button"
				variant="secondary"
			>
				{tcup("draw.watch")}
			</Button>
		) : null;
	/** The cup round after the user's next league match, shown only outside cup and play-off positions. */
	const upcoming =
		screen.upcomingCup && cupRound === null && stage === null
			? screen.upcomingCup
			: null;
	const watchUpcomingDraw =
		upcoming &&
		!upcoming.drawPending &&
		isDrawnRound(upcoming.cup, upcoming.round) &&
		upcoming.matches.length > 0 ? (
			<Button
				onClick={() => drawWindow.watch(upcoming, false)}
				type="button"
				variant="secondary"
			>
				{tcup("draw.watch")}
			</Button>
		) : null;
	/** The user's match of a cup round. */
	const ownPairOf = (matches: readonly CupMatchView[] | undefined) =>
		matches?.find(
			(m) => m.homeClubId === userClubId || m.awayClubId === userClubId,
		);
	/** The user's second leg at this position or in the upcoming round: his first leg is shown. */
	const ownSecondLeg = [cup?.fixtures, upcoming?.matches]
		.map(ownPairOf)
		.find((m) => m?.firstLeg && !m.result);
	const upcomingText = (u: NonNullable<typeof upcoming>) => {
		if (u.matches.length === 0) return tcup(pendingPairsKey(u.cup, u.round));
		const own = u.ownFixture;
		if (!own) return tcup("upcomingNoOwnMatch");
		const league = leagueShortKeyOf(own.opponentLeagueApiId);
		return tcup("fixture", {
			opponent: own.opponent,
			league: league ? tshort(league) : "none",
			venue: own.neutral ? "neutral" : own.home ? "home" : "away",
			date: formatDate(own.kickoffAt),
		});
	};
	type ScreenTab = RoundScreenData["tabs"][number];
	// The user's league without the parameter (the default tab).
	const leagueHref = (x: ScreenTab) =>
		x.own ? `/game/${gameId}` : `/game/${gameId}?liga=${x.competitionSeasonId}`;
	const leagueTab = (x: ScreenTab) => {
		const key = leagueKeyOf(x.leagueApiId);
		return {
			href: leagueHref(x),
			label: key ? t(`leagueTab.${key}`) : String(x.leagueApiId),
			active: x.competitionSeasonId === screen.league.competitionSeasonId,
		};
	};
	const countries = groupByCountry(screen.tabs);
	// The country follows from the league shown; picking one opens its league in the URL, and the
	// picker answers at once while that league loads.
	const [country, showCountry] = useOptimistic<CareerCountry>(
		careerLeagueOf(screen.league.leagueApiId).country,
	);
	const [switching, startSwitch] = useTransition();
	const pickCountry = (next: CareerCountry) => {
		const league = openingLeague(
			countries.find((c) => c.country === next)?.leagues ?? [],
		);
		if (next === country || !league) return;
		startSwitch(() => {
			showCountry(next);
			router.push(leagueHref(league), { scroll: false });
		});
	};
	// Time zone comes from the request config (Europe/Warsaw) through the client provider.
	const formatDate = (d: Date) =>
		format.dateTime(d, { dateStyle: "medium", timeStyle: "short" });
	const subtitle = () => {
		if (atSeasonEnd) return t("seasonEnd", { season: screen.seasonNo });
		if (cupRound !== null) {
			return t("cup.subtitle", {
				season: screen.seasonNo,
				cup: cupName,
				round: cupRoundName(cupRound),
			});
		}
		if (stage !== null) {
			return t("playoffs.header", {
				season: screen.seasonNo,
				id: stage,
				stage: t(`playoffs.stage.${stage}`),
			});
		}
		return t("seasonRound", {
			season: screen.seasonNo,
			round: screen.round,
			total: screen.totalRounds,
		});
	};
	const nextMatchText = (m: NonNullable<typeof nextMatch>) => {
		const date = formatDate(m.kickoffAt);
		if (cupRound !== null) {
			// The opponent's league (a tie across tiers), from the user's own pair of the round.
			const ownPair = ownPairOf(cup?.fixtures);
			const opponentLeague = ownPair
				? leagueShortKeyOf(
						ownPair.homeClubId === screen.clubId
							? ownPair.awayLeagueApiId
							: ownPair.homeLeagueApiId,
					)
				: null;
			return t("cup.fixture", {
				opponent: m.opponent,
				league: opponentLeague ? tshort(opponentLeague) : "none",
				venue: m.neutral ? "neutral" : m.home ? "home" : "away",
				date,
			});
		}
		if (stage !== null) {
			return t("playoffs.fixture", {
				opponent: m.opponent,
				venue: m.neutral ? "neutral" : m.home ? "home" : "away",
				date,
				stage: t(`playoffs.stage.${stage}`),
			});
		}
		return t("fixture", {
			opponent: m.opponent,
			venue: m.home ? "home" : "away",
			date,
			round: m.round,
		});
	};

	/** The panel of the user's next match is on screen: he has a club and no offers to decide. */
	const nextMatchPanel =
		screen.employment.employed &&
		screen.employment.pendingOffers === 0 &&
		!atSeasonEnd;

	/** The notice that the AI played out the user's last match. */
	const aiNotice = screen.aiFinished ? (
		<p className="bg-highlight text-foreground rounded px-3 py-2 text-sm">
			{t("aiFinished", {
				home: screen.aiFinished.home,
				homeGoals: screen.aiFinished.score.home,
				awayGoals: screen.aiFinished.score.away,
				away: screen.aiFinished.away,
				minute: screen.aiFinished.fromMinute,
			})}
		</p>
	) : null;

	/** The shown league is over: its country has reached its play-offs or the season end. */
	const shownLeagueOver =
		atSeasonEnd ||
		CALENDAR.playoffRoundOf(
			screen.step,
			careerLeagueOf(screen.league.leagueApiId).country,
		) !== null;
	const tableTab: TabItem = {
		id: "table",
		label: t("tabs.table"),
		content: (
			<div className="flex flex-col gap-2 text-sm">
				{shownLeagueOver ? (
					<h2 className="text-base font-bold">{t("playoffs.finalTable")}</h2>
				) : null}
				<CountryTabs
					countries={countries.map((c) => ({
						country: c.country,
						content: (
							<LeagueTabs
								label={t("leagues")}
								tabs={c.leagues.map(leagueTab)}
							/>
						),
					}))}
					onValueChange={pickCountry}
					value={country}
				/>
				<div aria-busy={switching} className={switching ? "opacity-50" : ""}>
					<LeagueTable
						gameId={gameId}
						key={screen.league.competitionSeasonId}
						standings={screen.standings}
						userClubId={screen.highlightClubId}
						zones={screen.zones}
					/>
				</div>
			</div>
		),
	};
	const rankingTab: TabItem | null = ranking
		? {
				id: "ranking",
				label: t("tabs.coachRanking"),
				content: (
					<div className="flex flex-col gap-2">
						<CoachRankingTable gameId={gameId} rows={ranking.around} />
						<BackLink
							className="self-start text-sm"
							href={`/game/${gameId}/ranking`}
						>
							{tc("ranking")}
						</BackLink>
					</div>
				),
			}
		: null;
	const previousTab: TabItem = {
		id: "previous",
		label: t("tabs.previousRound"),
		content: (
			<div className="text-sm">
				{previousPlayoff ? (
					<>
						<h2 className="mb-2 text-base font-bold">
							{t("playoffs.previousStage", {
								stage: t(`playoffs.stage.${previousPlayoff.stage}`),
							})}
						</h2>
						{playoffCards(previousPlayoff.leagues).map((card) => (
							<div className="mb-2" key={card.key}>
								<h3 className="text-muted-foreground font-semibold">
									<PlayoffCardTitle card={card} />
								</h3>
								<RoundResults
									gameId={gameId}
									matches={card.items
										.flatMap((l) => l.matches)
										.map((m) => ({
											...m,
											note: [
												m.extraTime ? t("playoffs.aet") : null,
												m.penalties ? t("playoffs.pens", m.penalties) : null,
											]
												.filter((x) => x !== null)
												.join(", "),
										}))}
									userClubId={userClubId}
								/>
							</div>
						))}
					</>
				) : previousRound ? (
					<RoundResults
						gameId={gameId}
						matches={previousRound.matches}
						userClubId={userClubId}
					/>
				) : (
					<p>{t("noPreviousRound")}</p>
				)}
			</div>
		),
	};
	const rightTabs = [tableTab, rankingTab, previousTab].filter(
		(x): x is TabItem => x !== null,
	);

	return (
		<PageShell className="flex min-h-dvh flex-col gap-3 p-3 lg:grid lg:h-dvh lg:grid-cols-5 lg:grid-rows-1 lg:overflow-hidden">
			<div className="flex flex-col gap-3 lg:col-span-2 lg:min-h-0 lg:overflow-y-auto">
				<header>
					<BackLink className="text-sm" href="/">
						{t("backToGames")}
					</BackLink>
					<div className="mt-1 flex flex-wrap items-center justify-between gap-2">
						<div>
							<h1 className="text-2xl font-extrabold">
								{screen.clubId !== null && screen.clubName !== null ? (
									<Link
										className="hover:underline"
										href={`/game/${gameId}/klub/${screen.clubId}`}
									>
										{screen.clubName}
									</Link>
								) : (
									to("noClub")
								)}
							</h1>
							<p className="text-sm">
								{t.rich("coachLine", {
									name: screen.coach.name,
									link: (chunks) => (
										<Link
											className="font-semibold hover:underline"
											href={`/game/${gameId}/trener/${screen.coach.coachId}`}
										>
											{chunks}
										</Link>
									),
								})}
							</p>
						</div>
						<div className="flex flex-wrap gap-2">
							{screen.seasonNo > 1 || atSeasonEnd ? (
								<Link
									className={buttonClass("secondary", "sm")}
									href={`/game/${gameId}/historia`}
								>
									{tc("history")}
								</Link>
							) : null}
							{(cup && cup.rounds.length > 0) || screen.seasonNo > 1 ? (
								<Link
									className={buttonClass("secondary", "sm")}
									href={`/game/${gameId}/rekordy`}
								>
									{tc("records")}
								</Link>
							) : null}
							{(cup && cup.rounds.length > 0) || screen.seasonNo > 1 ? (
								<Link
									className={buttonClass("secondary", "sm")}
									// Only a cup round played now picks the tab: else the cup screen opens the nearest cup.
									href={`/game/${gameId}/puchar${cup && cupRound !== null ? `?cup=${cup.cup}` : ""}`}
								>
									{tcup("button")}
								</Link>
							) : null}
							{screen.startSwapsLeft > 0 ? (
								<Link
									className={buttonClass("secondary", "sm")}
									href={`/game/${gameId}/wymiany`}
								>
									{START_SWAPS > 1
										? tsw("button", {
												left: screen.startSwapsLeft,
												total: START_SWAPS,
											})
										: tsw("title")}
								</Link>
							) : null}
							<Link
								className={buttonClass("secondary", "sm")}
								href={`/game/${gameId}/okno`}
							>
								{tcw("menu")}
							</Link>
							<Link
								className={buttonClass("secondary", "sm")}
								href={`/game/${gameId}/transfery`}
							>
								{ttr("menu")}
							</Link>
							<Link
								className={buttonClass("secondary", "sm")}
								href={`/game/${gameId}/ranking`}
							>
								{tc("ranking")}
							</Link>
							<Link
								className={buttonClass("secondary", "sm")}
								href={`/game/${gameId}/sklad`}
							>
								{t("lineup")}
							</Link>
						</div>
					</div>
					<p className="text-muted-foreground text-sm">{subtitle()}</p>
					{queryError ? (
						<p className="text-danger text-sm" role="alert">
							{errorText(te, queryError)}
						</p>
					) : null}
				</header>

				{/* First, so that an open window is on screen without scrolling. */}
				{screen.transferWindow ? (
					<TransferWindowPanel
						gameId={gameId}
						open={screen.transferWindow}
						seasonNo={screen.seasonNo}
					/>
				) : null}

				{ranking ? <RankingStrip gameId={gameId} ranking={ranking} /> : null}

				{screen.goal ? <BoardGoal goal={screen.goal} /> : null}

				{screen.employment.pendingOffers > 0 ? (
					<CoachOffers gameId={gameId} />
				) : atSeasonEnd ? (
					<>
						{aiNotice}
						<div className="flex flex-wrap items-start gap-3">
							<StartSeasonButton
								gameId={gameId}
								nextSeasonNo={screen.seasonNo + 1}
							/>
							<Link
								className={buttonClass("secondary")}
								href={`/game/${gameId}/sezon/${screen.seasonNo}`}
							>
								{t("summary")}
							</Link>
						</div>
						{seasonEndLoading ? (
							<p className="text-muted-foreground text-sm" role="status">
								{tc("loading")}
							</p>
						) : null}
						{(finished?.cups ?? []).map((cup) => (
							<CupFinalSummary
								cup={cup}
								gameId={gameId}
								key={cup.final.cup}
								userClubId={userClubId}
							/>
						))}
						{finished ? (
							<SeasonOverview
								gameId={gameId}
								leagueApiId={finished.leagueApiId}
								overview={finished.overview}
								playoffs={finished.playoffs}
								seasonNo={finished.seasonNo}
								userClubId={userClubId}
							/>
						) : null}
						{developmentQuery.data ? (
							<DevelopmentPanel
								gameId={gameId}
								rows={developmentQuery.data}
								seasonNo={screen.seasonNo}
							/>
						) : null}
					</>
				) : !screen.employment.employed ? (
					<UnemployedPanel
						gameId={gameId}
						seasonNo={screen.seasonNo}
						step={screen.step}
					/>
				) : (
					<Panel>
						{aiNotice ? <div className="mb-2">{aiNotice}</div> : null}
						<h2 className={heading}>
							{cupRound !== null
								? tcup("header", {
										cup: cupName,
										round: cupRoundName(cupRound),
									})
								: t("nextMatch")}
						</h2>
						{nextMatch ? (
							<>
								<p>{nextMatchText(nextMatch)}</p>
								{cupRound !== null && ownSecondLeg ? (
									<p className="text-muted-foreground text-sm">
										<FirstLeg match={ownSecondLeg} />
									</p>
								) : null}
								<div className="mt-2 flex flex-wrap items-center gap-2">
									{!live && startGate(screen.transferWindow) === "requests" ? (
										<Link
											className={buttonClass()}
											href={`/game/${gameId}/transfery`}
										>
											{ttr("open.goRequests")}
										</Link>
									) : (
										<Link
											className={buttonClass()}
											href={`/game/${gameId}/mecz`}
										>
											{live
												? t("backToMatch")
												: stage !== null || cupRound !== null
													? t("playoffs.toMatch")
													: t("playMatch")}
										</Link>
									)}
									{watchDraw}
									{watchUpcomingDraw}
								</div>
							</>
						) : drawPrompt && !cup?.out ? (
							drawPrompt
						) : cupRound !== null ? (
							<>
								<p className="mb-2">
									{cup?.out ? t("cup.out") : t("cup.noOwnMatch")}
								</p>
								<div className="flex flex-wrap items-start gap-2">
									<PlayStageButton
										cup
										gameId={gameId}
										seasonNo={screen.seasonNo}
										step={screen.step}
										transferWindow={screen.transferWindow}
									/>
									{watchDraw}
								</div>
								{drawPrompt ? <div className="mt-3">{drawPrompt}</div> : null}
							</>
						) : stage !== null ? (
							<>
								<p className="mb-2">{t("playoffs.noOwnMatch")}</p>
								<PlayStageButton
									gameId={gameId}
									seasonNo={screen.seasonNo}
									step={screen.step}
									transferWindow={screen.transferWindow}
								/>
							</>
						) : (
							<p>{t("seasonFinished")}</p>
						)}
						{upcoming ? (
							<div className="text-muted-foreground mt-2 text-sm">
								<p>
									{tcup("upcoming", {
										cup: tl(cupKeyOf(upcoming.cup)),
										round: tcup(cupRoundKey(upcoming.cup, upcoming.round)),
									})}
								</p>
								{upcoming.drawPending ? (
									<div className="mt-1">
										<DrawPrompt draw={upcoming} drawWindow={drawWindow} />
									</div>
								) : (
									<p>{upcomingText(upcoming)}</p>
								)}
								{ownSecondLeg ? (
									<p>
										<FirstLeg match={ownSecondLeg} />
									</p>
								) : null}
								{nextMatch ? null : watchUpcomingDraw ? (
									<div className="mt-2">{watchUpcomingDraw}</div>
								) : null}
							</div>
						) : null}
					</Panel>
				)}

				{cup?.drawPending && cupRound !== null ? (
					// With a club and no offers the prompt is in the panel of the next match.
					nextMatchPanel ? null : (
						<Panel className="w-full max-w-3xl">
							<h3 className="text-muted-foreground mb-1 text-sm">
								{t("cup.fixtures", { round: cupRoundName(cupRound) })}
							</h3>
							{drawPrompt}
						</Panel>
					)
				) : cup && cupRound !== null ? (
					<CupMatches
						cup={cup.cup}
						gameId={gameId}
						matches={cup.fixtures}
						title={t("cup.fixtures", { round: cupRoundName(cupRound) })}
						userClubId={userClubId}
					/>
				) : null}

				{playoffs && playoffs.ladders.length > 0 ? (
					<PlayoffLadders
						country={screen.country}
						gameId={gameId}
						ladders={playoffs.ladders}
						userClubId={userClubId}
					/>
				) : null}

				{cup?.previous && !atSeasonEnd ? (
					<CupMatches
						cup={cup.cup}
						gameId={gameId}
						matches={cup.previous.matches}
						title={t("cup.previous", {
							round: cupRoundName(cup.previous.round),
						})}
						userClubId={userClubId}
					/>
				) : null}
			</div>

			<div className="flex flex-col lg:col-span-3 lg:min-h-0">
				<Tabs
					className="lg:min-h-0 lg:flex-1"
					defaultValue="table"
					panelClassName="lg:flex-1 lg:overflow-y-auto"
					tabs={rightTabs}
				/>
			</div>
			{drawWindow.element}
		</PageShell>
	);
}
