// The end of a season across the world: champions, promotions and relegations of every league, the
// user's league of the next season and the play-off ladders. Shared by the end-of-season screen
// and the season summary. No state: renders on the server.

import Link from "next/link";
import { useTranslations } from "next-intl";

import { leagueKeyOf } from "~/i18n/labels";
import type {
	SeasonOverview as Overview,
	SummaryPlayoff,
} from "~/server/game/season-summary";
import { PlayoffLadders } from "./playoff-ladders";

export function SeasonOverview({
	seasonNo,
	overview,
	playoffs,
	userClubId,
	gameId,
}: {
	/** The finished season. */
	seasonNo: number;
	overview: Overview;
	playoffs: SummaryPlayoff[];
	userClubId: number;
	/** Set = club names link to the club dashboard of this game. */
	gameId?: number;
}) {
	const t = useTranslations("season.moves");
	const th = useTranslations("history.move");
	const tl = useTranslations("career.league");
	const leagueName = (leagueApiId: number) => {
		const key = leagueKeyOf(leagueApiId);
		return key ? tl(key) : String(leagueApiId);
	};
	const club = (c: { clubId: number; name: string }, suffix = "") => (
		<span
			className={c.clubId === userClubId ? "bg-highlight rounded px-1" : ""}
			key={c.clubId}
		>
			{gameId === undefined ? (
				c.name
			) : (
				<Link
					className="hover:underline"
					href={`/game/${gameId}/klub/${c.clubId}`}
				>
					{c.name}
				</Link>
			)}
			{suffix}
		</span>
	);
	const line = (label: string, clubs: React.ReactNode[]) =>
		clubs.length > 0 ? (
			<div className="border-border grid grid-cols-[7rem_1fr] gap-2 border-t py-1">
				<dt className="text-muted-foreground">{label}</dt>
				<dd className="flex flex-wrap gap-x-3">{clubs}</dd>
			</div>
		) : null;

	return (
		<>
			<section className="flex w-full max-w-3xl flex-col gap-3">
				<h2 className="text-xl font-bold">
					{overview.hasMoves ? t("title") : t("champions")}
				</h2>
				{overview.next ? (
					<p className="bg-highlight text-foreground rounded-lg px-4 py-3 font-semibold">
						{t("next", {
							season: seasonNo + 1,
							league: leagueName(overview.next.leagueApiId),
							move: th(overview.next.move),
						})}
					</p>
				) : null}
				{overview.leagues.map((l) => (
					<div
						className="border-border bg-surface rounded-lg border p-3 text-sm"
						key={l.leagueApiId}
					>
						<h3 className="mb-1 text-base font-bold">
							{leagueName(l.leagueApiId)}
						</h3>
						<dl>
							<div className="border-border grid grid-cols-[7rem_1fr] gap-2 border-t py-1">
								<dt className="text-muted-foreground">{t("champion")}</dt>
								<dd className="font-bold">{l.champion}</dd>
							</div>
							{line(
								t("promoted"),
								l.promoted.map((c) => club(c)),
							)}
							{line(t("playoff"), l.playoff ? [club(l.playoff)] : [])}
							{line(
								t("relegated"),
								l.relegated.map((c) =>
									// The pool groups are drawn, so say where each club goes.
									club(
										c,
										new Set(l.relegated.map((x) => x.to)).size > 1
											? ` (→ ${leagueName(c.to)})`
											: "",
									),
								),
							)}
						</dl>
					</div>
				))}
			</section>
			{playoffs.length > 0 ? (
				<PlayoffLadders
					gameId={gameId}
					ladders={playoffs}
					userClubId={userClubId}
				/>
			) : null}
		</>
	);
}
