import { TRPCError } from "@trpc/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";

import { CALENDAR } from "~/engine/world-calendar";
import { cupRoundKey, leagueKeyOf } from "~/i18n/labels";
import { api } from "~/trpc/server";
import { BoardGoal } from "./_components/board-goal";
import { CoachRankingTable } from "./_components/coach-ranking-table";
import { CoachWindow } from "./_components/coach-window";
import { CupFinalSummary, CupMatches } from "./_components/cup-round";
import { DevelopmentPanel } from "./_components/development-panel";
import { LeagueTable } from "./_components/league-table";
import { LeagueTabs } from "./_components/league-tabs";
import { PlayoffLadders } from "./_components/playoff-ladders";
import { RankingStrip } from "./_components/ranking-strip";
import {
	PlayStageButton,
	StartSeasonButton,
} from "./_components/season-actions";
import { SeasonOverview } from "./_components/season-overview";

export const dynamic = "force-dynamic";

const MAX_INT = 2147483647;

/** `?liga=` as a competition season id; anything else means the user's league. */
function leagueParam(value: string | string[] | undefined): number | undefined {
	const v = Array.isArray(value) ? value[0] : value;
	if (!v || !/^[1-9]\d*$/.test(v)) return undefined;
	const n = Number(v);
	return n <= MAX_INT ? n : undefined;
}

export default async function GamePage({
	params,
	searchParams,
}: {
	params: Promise<{ id: string }>;
	searchParams: Promise<{ liga?: string | string[] }>;
}) {
	const { id } = await params;
	const competitionSeasonId = leagueParam((await searchParams).liga);
	if (!/^[1-9]\d*$/.test(id)) notFound();
	const gameId = Number(id);
	if (!Number.isSafeInteger(gameId)) notFound();

	await api.match.settle({ gameId });

	let screen: Awaited<ReturnType<typeof api.game.roundScreen>>;
	try {
		try {
			screen = await api.game.roundScreen({ gameId, competitionSeasonId });
		} catch (e) {
			// A league outside the game's world: the user's league instead.
			if (
				competitionSeasonId === undefined ||
				!(e instanceof TRPCError && e.code === "BAD_REQUEST")
			) {
				throw e;
			}
			screen = await api.game.roundScreen({ gameId });
		}
	} catch (e) {
		if (e instanceof TRPCError && e.code === "NOT_FOUND") notFound();
		throw e;
	}
	const { nextMatch, previousRound, previousPlayoff, playoffs, ranking, cup } =
		screen;
	/** The cup round played at this position; null at the league and play-off positions. */
	const cupRound = cup?.round ?? null;
	// The finished season waiting for the next one (CALENDAR.SEASON_END_POSITION); null while it is played.
	const finished =
		screen.step >= CALENDAR.SEASON_END_POSITION
			? await api.game.season({ gameId, seasonNo: screen.seasonNo })
			: null;
	const development = finished
		? await api.game.development({ gameId, seasonNo: screen.seasonNo })
		: [];
	const live = await api.match.view({ gameId });
	const t = await getTranslations("round");
	const tc = await getTranslations("common");
	const tcup = await getTranslations("round.cup");
	const tl = await getTranslations("career.league");
	const tabs = screen.tabs.map((x) => {
		const key = leagueKeyOf(x.leagueApiId);
		return {
			// The user's league without the parameter (the default tab).
			href: x.own
				? `/game/${gameId}`
				: `/game/${gameId}?liga=${x.competitionSeasonId}`,
			label: key ? t(`leagueTab.${key}`) : String(x.leagueApiId),
			active: x.competitionSeasonId === screen.league.competitionSeasonId,
		};
	});
	const format = await getFormatter();
	// Time zone comes from the request config (Europe/Warsaw).
	const formatDate = (d: Date) =>
		format.dateTime(d, { dateStyle: "medium", timeStyle: "short" });
	const subtitle = () => {
		if (finished) return t("seasonEnd", { season: screen.seasonNo });
		if (cupRound !== null) {
			return t("cup.subtitle", {
				season: screen.seasonNo,
				round: tcup(cupRoundKey(cupRound)),
			});
		}
		if (playoffs) {
			return t("playoffs.header", {
				season: screen.seasonNo,
				stage: t(`playoffs.stage.${playoffs.stage}`),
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
			return t("cup.fixture", {
				opponent: m.opponent,
				venue: m.neutral ? "neutral" : m.home ? "home" : "away",
				date,
			});
		}
		if (playoffs) {
			return t("playoffs.fixture", {
				opponent: m.opponent,
				venue: m.neutral ? "neutral" : m.home ? "home" : "away",
				date,
				stage: t(`playoffs.stage.${playoffs.stage}`),
			});
		}
		return t("fixture", {
			opponent: m.opponent,
			venue: m.home ? "home" : "away",
			date,
			round: m.round,
		});
	};

	/** The notice that the AI played out the user's last match. */
	const aiNotice = screen.aiFinished ? (
		<p className="mb-3 rounded bg-yellow-400/15 px-3 py-2 text-yellow-300">
			{t("aiFinished", {
				home: screen.aiFinished.home,
				homeGoals: screen.aiFinished.score.home,
				awayGoals: screen.aiFinished.score.away,
				away: screen.aiFinished.away,
				minute: screen.aiFinished.fromMinute,
			})}
		</p>
	) : null;

	return (
		<main className="flex min-h-screen flex-col items-center gap-8 bg-gradient-to-b from-[#0b3d1f] to-[#071a0e] px-4 py-10 text-white">
			<div className="w-full max-w-3xl">
				<Link className="text-green-200 hover:underline" href="/">
					{t("backToGames")}
				</Link>
				<div className="mt-2 flex items-center justify-between gap-4">
					<h1 className="text-3xl font-extrabold">{screen.clubName}</h1>
					<div className="flex gap-2">
						{screen.seasonNo > 1 || finished ? (
							<Link
								className="rounded bg-white/15 px-3 py-1.5 font-semibold hover:bg-white/25"
								href={`/game/${gameId}/historia`}
							>
								{tc("history")}
							</Link>
						) : null}
						<Link
							className="rounded bg-white/15 px-3 py-1.5 font-semibold hover:bg-white/25"
							href={`/game/${gameId}/ranking`}
						>
							{tc("ranking")}
						</Link>
						<Link
							className="rounded bg-white/15 px-3 py-1.5 font-semibold hover:bg-white/25"
							href={`/game/${gameId}/sklad`}
						>
							{t("lineup")}
						</Link>
					</div>
				</div>
				<p className="text-green-100">{subtitle()}</p>
			</div>

			{ranking ? (
				<div className="w-full max-w-3xl">
					<RankingStrip gameId={gameId} ranking={ranking} />
				</div>
			) : null}

			{screen.goal ? (
				<div className="w-full max-w-3xl">
					<BoardGoal goal={screen.goal} />
				</div>
			) : null}

			<CoachWindow gameId={gameId} window={screen.coachWindow} />

			{finished ? (
				<>
					{aiNotice ? <div className="w-full max-w-3xl">{aiNotice}</div> : null}
					<div className="flex w-full max-w-3xl flex-wrap items-start gap-3">
						<StartSeasonButton
							gameId={gameId}
							key={screen.seasonNo}
							nextSeasonNo={screen.seasonNo + 1}
						/>
						<Link
							className="rounded bg-white/15 px-4 py-2 font-semibold hover:bg-white/25"
							href={`/game/${gameId}/sezon/${screen.seasonNo}`}
						>
							{t("summary")}
						</Link>
					</div>
					{finished.cup ? (
						<CupFinalSummary
							cup={finished.cup}
							gameId={gameId}
							userClubId={screen.clubId}
						/>
					) : null}
					<SeasonOverview
						gameId={gameId}
						overview={finished.overview}
						playoffs={finished.playoffs}
						seasonNo={finished.seasonNo}
						userClubId={screen.clubId}
					/>
					<DevelopmentPanel
						gameId={gameId}
						rows={development}
						seasonNo={screen.seasonNo}
					/>
				</>
			) : (
				<section className="w-full max-w-3xl rounded-lg bg-white/10 p-4">
					{aiNotice}
					<h2 className="mb-2 text-xl font-bold">
						{cupRound !== null
							? tcup("header", { round: tcup(cupRoundKey(cupRound)) })
							: t("nextMatch")}
					</h2>
					{nextMatch ? (
						<>
							<p>{nextMatchText(nextMatch)}</p>
							<Link
								className="mt-3 inline-block rounded bg-green-500 px-4 py-2 font-bold text-[#071a0e] hover:bg-green-400"
								href={`/game/${gameId}/mecz`}
							>
								{live
									? t("backToMatch")
									: playoffs || cupRound !== null
										? t("playoffs.toMatch")
										: t("playMatch")}
							</Link>
						</>
					) : cupRound !== null ? (
						<>
							<p className="mb-3">
								{cup?.out ? t("cup.out") : t("cup.noOwnMatch")}
							</p>
							<PlayStageButton
								cup
								gameId={gameId}
								key={`${screen.seasonNo}-${screen.step}`}
								seasonNo={screen.seasonNo}
								step={screen.step}
							/>
						</>
					) : playoffs ? (
						<>
							<p className="mb-3">{t("playoffs.noOwnMatch")}</p>
							<PlayStageButton
								gameId={gameId}
								key={`${screen.seasonNo}-${screen.step}`}
								seasonNo={screen.seasonNo}
								step={screen.step}
							/>
						</>
					) : (
						<p>{t("seasonFinished")}</p>
					)}
				</section>
			)}

			{cup && cupRound !== null ? (
				<CupMatches
					gameId={gameId}
					matches={cup.fixtures}
					title={t("cup.fixtures", { round: tcup(cupRoundKey(cupRound)) })}
					userClubId={screen.clubId}
				/>
			) : null}

			{playoffs ? (
				<PlayoffLadders
					gameId={gameId}
					ladders={playoffs.ladders}
					userClubId={screen.clubId}
				/>
			) : null}

			{cup?.previous && !finished ? (
				<CupMatches
					gameId={gameId}
					matches={cup.previous.matches}
					title={t("cup.previous", {
						round: tcup(cupRoundKey(cup.previous.round)),
					})}
					userClubId={screen.clubId}
				/>
			) : null}

			{ranking ? (
				<section className="flex w-full max-w-3xl flex-col gap-2">
					<CoachRankingTable gameId={gameId} rows={ranking.around} />
					<Link
						className="self-start text-green-200 hover:underline"
						href={`/game/${gameId}/ranking`}
					>
						{tc("ranking")}
					</Link>
				</section>
			) : null}

			<section className="w-full max-w-3xl">
				<h2 className="mb-2 text-xl font-bold">
					{playoffs || finished ? t("playoffs.finalTable") : t("table")}
				</h2>
				<LeagueTabs label={t("leagues")} tabs={tabs} />
				<LeagueTable
					gameId={gameId}
					key={screen.league.competitionSeasonId}
					standings={screen.standings}
					userClubId={screen.highlightClubId}
					zones={screen.zones}
				/>
			</section>

			<section className="w-full max-w-3xl">
				{previousPlayoff ? (
					<>
						<h2 className="mb-2 text-xl font-bold">
							{t("playoffs.previousStage", {
								stage: t(`playoffs.stage.${previousPlayoff.stage}`),
							})}
						</h2>
						{previousPlayoff.leagues.map((l) => {
							const key = leagueKeyOf(l.leagueApiId);
							return (
								<div className="mb-2" key={l.leagueApiId}>
									<h3 className="font-semibold text-green-200">
										{key ? tl(key) : String(l.leagueApiId)}
									</h3>
									<ul className="flex flex-col gap-1">
										{l.matches.map((m) => (
											<li key={`${m.home}-${m.away}`}>
												{m.home} {m.homeGoals}:{m.awayGoals} {m.away}
												{m.extraTime || m.penalties
													? ` (${[
															m.extraTime ? t("playoffs.aet") : null,
															m.penalties
																? t("playoffs.pens", m.penalties)
																: null,
														]
															.filter((x) => x !== null)
															.join(", ")})`
													: ""}
											</li>
										))}
									</ul>
								</div>
							);
						})}
					</>
				) : (
					<>
						<h2 className="mb-2 text-xl font-bold">{t("previousRound")}</h2>
						{previousRound ? (
							<ul className="flex flex-col gap-1">
								{previousRound.matches.map((m) => (
									<li key={`${m.home}-${m.away}`}>
										{m.home} {m.homeGoals}:{m.awayGoals} {m.away}
									</li>
								))}
							</ul>
						) : (
							<p>{t("noPreviousRound")}</p>
						)}
					</>
				)}
			</section>
		</main>
	);
}
