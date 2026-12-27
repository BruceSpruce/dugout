import { TRPCError } from "@trpc/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { Panel } from "~/components/ui/panel";
import { leagueKeyOf } from "~/i18n/labels";
import { api } from "~/trpc/server";
import { BoardGoal } from "../../_components/board-goal";
import { CupFinalSummary } from "../../_components/cup-round";
import { DevelopmentPanel } from "../../_components/development-panel";
import { LeagueTable } from "../../_components/league-table";
import { SeasonOverview } from "../../_components/season-overview";

export const dynamic = "force-dynamic";

const MAX_INT = 2147483647;

export default async function SeasonSummaryPage({
	params,
}: {
	params: Promise<{ id: string; n: string }>;
}) {
	const { id, n } = await params;
	if (!/^[1-9]\d*$/.test(id) || !/^[1-9]\d*$/.test(n)) notFound();
	const gameId = Number(id);
	const seasonNo = Number(n);
	// Postgres integer range, as in the router's zod schema: larger ids are a 404, not a 500.
	if (gameId > MAX_INT || seasonNo > MAX_INT) notFound();

	// The AI finished an abandoned match: the round screen shows the notice.
	const { settled } = await api.match.settle({ gameId });
	if (settled) redirect(`/game/${gameId}`);

	let data: Awaited<ReturnType<typeof api.game.season>>;
	try {
		data = await api.game.season({ gameId, seasonNo });
	} catch (e) {
		if (e instanceof TRPCError && e.code === "NOT_FOUND") notFound();
		throw e;
	}
	const { user, stats } = data;
	// No club that season: nothing to highlight.
	const userClubId = data.userClubId ?? -1;
	const development = await api.game.development({ gameId, seasonNo });
	const t = await getTranslations("season");
	const tc = await getTranslations("common");
	const tl = await getTranslations("career.league");
	const leagueKey = leagueKeyOf(data.leagueApiId);
	const format = await getFormatter();
	/** Decimal in the player's language, fixed digits. */
	const num = (v: number, digits: number) =>
		format.number(v, {
			minimumFractionDigits: digits,
			maximumFractionDigits: digits,
		});

	return (
		<PageShell className="flex min-h-screen flex-col items-center gap-8 px-4 py-10">
			<div className="w-full max-w-3xl">
				<div className="flex items-center justify-between gap-4">
					<BackLink href={`/game/${id}`}>{tc("backToRound")}</BackLink>
					<Link
						className="text-link hover:underline"
						href={`/game/${id}/historia`}
					>
						{tc("history")}
					</Link>
				</div>
				<h1 className="mt-2 text-3xl font-extrabold">
					{t("title", { season: data.seasonNo })}
				</h1>
				{leagueKey ? (
					<p className="text-foreground">
						{t("league", { league: tl(leagueKey) })}
					</p>
				) : null}
				<p className="text-foreground">
					{t("champion", { champion: data.champion })}
				</p>
			</div>

			<div
				className={`grid w-full max-w-3xl items-start gap-3 ${data.goal ? "sm:grid-cols-2" : ""}`}
			>
				<Panel padding="lg">
					<h2 className="mb-2 text-xl font-bold">{t("yourSeason")}</h2>
					<ul className="flex flex-col gap-1">
						<li>{t("position", { value: user.position })}</li>
						<li>{t("points", { value: user.points })}</li>
						<li>
							{t("record", {
								won: user.won,
								drawn: user.drawn,
								lost: user.lost,
							})}
						</li>
						<li>
							{t("goals", { for: user.goalsFor, against: user.goalsAgainst })}
						</li>
					</ul>
				</Panel>
				{data.goal ? <BoardGoal goal={data.goal} /> : null}
			</div>

			{data.cups.map((cup) => (
				<CupFinalSummary
					cup={cup}
					gameId={gameId}
					key={cup.final.cup}
					userClubId={userClubId}
				/>
			))}

			<section className="w-full max-w-3xl">
				<h2 className="mb-2 text-xl font-bold">{t("finalTable")}</h2>
				<LeagueTable
					gameId={gameId}
					standings={data.standings}
					userClubId={userClubId}
					zones={data.zones}
				/>
			</section>

			<Panel className="w-full max-w-3xl" padding="lg">
				<h2 className="mb-2 text-xl font-bold">{t("leagueStats")}</h2>
				<ul className="flex flex-col gap-1">
					<li>{t("matches", { value: format.number(stats.matches) })}</li>
					<li>{t("goalsPerMatch", { value: num(stats.goalsPerMatch, 2) })}</li>
					<li>{t("homeWins", { value: num(stats.homeWinPct, 1) })}</li>
					<li>{t("draws", { value: num(stats.drawPct, 1) })}</li>
					<li>{t("awayWins", { value: num(stats.awayWinPct, 1) })}</li>
				</ul>
			</Panel>

			<SeasonOverview
				gameId={gameId}
				leagueApiId={data.leagueApiId}
				overview={data.overview}
				playoffs={data.playoffs}
				seasonNo={data.seasonNo}
				userClubId={userClubId}
			/>

			<DevelopmentPanel
				gameId={gameId}
				rows={development}
				seasonNo={data.seasonNo}
			/>
		</PageShell>
	);
}
