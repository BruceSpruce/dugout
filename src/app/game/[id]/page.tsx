import { TRPCError } from "@trpc/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";

import { leagueKeyOf } from "~/i18n/labels";
import { api } from "~/trpc/server";
import { CoachRankingTable } from "./_components/coach-ranking-table";
import { LeagueTable } from "./_components/league-table";
import { LeagueTabs } from "./_components/league-tabs";
import { RankingStrip } from "./_components/ranking-strip";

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
	const { nextMatch, previousRound, ranking } = screen;
	const live = await api.match.view({ gameId });
	const t = await getTranslations("round");
	const tc = await getTranslations("common");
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

	return (
		<main className="flex min-h-screen flex-col items-center gap-8 bg-gradient-to-b from-[#0b3d1f] to-[#071a0e] px-4 py-10 text-white">
			<div className="w-full max-w-3xl">
				<Link className="text-green-200 hover:underline" href="/">
					{t("backToGames")}
				</Link>
				<div className="mt-2 flex items-center justify-between gap-4">
					<h1 className="text-3xl font-extrabold">{screen.clubName}</h1>
					<div className="flex gap-2">
						{screen.seasonNo > 1 ? (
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
				<p className="text-green-100">
					{t("seasonRound", {
						season: screen.seasonNo,
						round: screen.round,
						total: screen.totalRounds,
					})}
				</p>
			</div>

			{screen.lastSeason ? (
				<section className="w-full max-w-3xl rounded-lg bg-yellow-400/15 p-4 text-yellow-200">
					<p className="font-semibold">
						{t("seasonOver", {
							season: screen.lastSeason.seasonNo,
							champion: screen.lastSeason.champion,
							position: screen.lastSeason.position,
						})}
					</p>
					<Link
						className="mt-2 inline-block rounded bg-yellow-400 px-3 py-1.5 font-bold text-[#071a0e] hover:bg-yellow-300"
						href={`/game/${gameId}/sezon/${screen.lastSeason.seasonNo}`}
					>
						{t("summary")}
					</Link>
				</section>
			) : null}

			{ranking ? (
				<div className="w-full max-w-3xl">
					<RankingStrip ranking={ranking} />
				</div>
			) : null}

			<section className="w-full max-w-3xl rounded-lg bg-white/10 p-4">
				{screen.aiFinished ? (
					<p className="mb-3 rounded bg-yellow-400/15 px-3 py-2 text-yellow-300">
						{t("aiFinished", {
							home: screen.aiFinished.home,
							homeGoals: screen.aiFinished.score.home,
							awayGoals: screen.aiFinished.score.away,
							away: screen.aiFinished.away,
							minute: screen.aiFinished.fromMinute,
						})}
					</p>
				) : null}
				<h2 className="mb-2 text-xl font-bold">{t("nextMatch")}</h2>
				{nextMatch ? (
					<p>
						{t("fixture", {
							opponent: nextMatch.opponent,
							venue: nextMatch.home ? "home" : "away",
							date: formatDate(nextMatch.kickoffAt),
							round: nextMatch.round,
						})}
					</p>
				) : (
					<p>{t("seasonFinished")}</p>
				)}
				{nextMatch ? (
					<Link
						className="mt-3 inline-block rounded bg-green-500 px-4 py-2 font-bold text-[#071a0e] hover:bg-green-400"
						href={`/game/${gameId}/mecz`}
					>
						{live ? t("backToMatch") : t("playMatch")}
					</Link>
				) : null}
			</section>

			{ranking ? (
				<section className="flex w-full max-w-3xl flex-col gap-2">
					<CoachRankingTable rows={ranking.around} />
					<Link
						className="self-start text-green-200 hover:underline"
						href={`/game/${gameId}/ranking`}
					>
						{tc("ranking")}
					</Link>
				</section>
			) : null}

			<section className="w-full max-w-3xl">
				<h2 className="mb-2 text-xl font-bold">{t("table")}</h2>
				<LeagueTabs label={t("leagues")} tabs={tabs} />
				<LeagueTable
					key={screen.league.competitionSeasonId}
					standings={screen.standings}
					userClubId={screen.highlightClubId}
					zones={screen.zones}
				/>
			</section>

			<section className="w-full max-w-3xl">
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
			</section>
		</main>
	);
}
