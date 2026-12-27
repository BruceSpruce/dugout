// The end of a season across the world: champions, promotions and relegations of every league (one
// country at a time) with its play-off ladders and the user's league of the next season. Shared by the
// end-of-season screen and the season summary. No state: renders on the server.

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Panel } from "~/components/ui/panel";
import {
	CAREER_LEAGUES,
	type CareerCountry,
	careerLeagueOf,
} from "~/engine/career-leagues";
import { leagueKeyOf } from "~/i18n/labels";
import type {
	SeasonOverview as Overview,
	SummaryPlayoff,
} from "~/server/game/season-summary";
import { CountryTabs } from "./country-tabs";
import { groupByCountry } from "./league-countries";
import { PlayoffLadders } from "./playoff-ladders";

/** Leagues on the tier of a league, in its country. */
const groupsOfTier = (leagueApiId: number): number => {
	const { country, tier } = careerLeagueOf(leagueApiId);
	return CAREER_LEAGUES.filter((l) => l.country === country && l.tier === tier)
		.length;
};

export function SeasonOverview({
	seasonNo,
	leagueApiId,
	overview,
	playoffs,
	userClubId,
	gameId,
}: {
	/** The finished season. */
	seasonNo: number;
	/** The user's league of that season: its country is open first. */
	leagueApiId: number;
	overview: Overview;
	playoffs: SummaryPlayoff[];
	userClubId: number;
	/** Set = club names link to the club dashboard of this game. */
	gameId?: number;
}) {
	const t = useTranslations("season.moves");
	const th = useTranslations("history.move");
	const tl = useTranslations("career.league");
	const leagueName = (id: number) => {
		const key = leagueKeyOf(id);
		return key ? tl(key) : String(id);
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
	const country = careerLeagueOf(leagueApiId).country;
	const countries = groupByCountry(overview.leagues);
	const heldBack = overview.leagues.flatMap((l) =>
		l.blocked.filter((b) => b.lost === "playoffWin").map((b) => b.clubId),
	);
	const ladders = (of: CareerCountry) => {
		const own = playoffs.filter(
			(p) => careerLeagueOf(p.leagueApiId).country === of,
		);
		return own.length > 0 ? (
			<PlayoffLadders
				gameId={gameId}
				heldBack={heldBack}
				ladders={own}
				picker={false}
				userClubId={userClubId}
			/>
		) : null;
	};
	/** A reserve team and why its season ended otherwise, naming its senior team. */
	const reserve = (
		c: Overview["leagues"][number]["dragged"][number],
		reason:
			| "dragged"
			| `lost.${Overview["leagues"][number]["blocked"][number]["lost"]}`,
	) => (
		<span className="basis-full" key={c.clubId}>
			{t.rich(reason, {
				club: () => club(c),
				senior: () => club(c.senior),
			})}
		</span>
	);
	const line = (label: string, clubs: React.ReactNode[]) =>
		clubs.length > 0 ? (
			<div className="border-border grid grid-cols-[7rem_1fr] gap-2 border-t py-1">
				<dt className="text-muted-foreground">{label}</dt>
				<dd className="flex flex-wrap gap-x-3">{clubs}</dd>
			</div>
		) : null;

	const leagueEnd = (l: Overview["leagues"][number]) => (
		<Panel className="text-sm" key={l.leagueApiId}>
			<h3 className="mb-1 text-base font-bold">{leagueName(l.leagueApiId)}</h3>
			<dl>
				<div className="border-border grid grid-cols-[7rem_1fr] gap-2 border-t py-1">
					<dt className="text-muted-foreground">{t("champion")}</dt>
					<dd className="font-bold">{l.champion}</dd>
				</div>
				{line(
					t("promoted"),
					l.promoted.map((c) => club(c)),
				)}
				{line(
					t("playoff"),
					l.playoff.map((c) => club(c)),
				)}
				{line(
					t("relegated"),
					l.relegated.map((c) =>
						// A tier of several groups: say which one each club goes to.
						club(c, groupsOfTier(c.to) > 1 ? ` (→ ${leagueName(c.to)})` : ""),
					),
				)}
				{line(
					t("blocked"),
					l.blocked.map((c) => reserve(c, `lost.${c.lost}`)),
				)}
				{line(
					t("reserves"),
					l.dragged.map((c) => reserve(c, "dragged")),
				)}
			</dl>
		</Panel>
	);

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
				<CountryTabs
					countries={countries.map((c) => ({
						country: c.country,
						content: (
							<>
								{c.leagues.map(leagueEnd)}
								{countries.length > 1 ? ladders(c.country) : null}
							</>
						),
					}))}
					defaultValue={country}
					panelClassName="flex flex-col gap-3"
				/>
			</section>
			{countries.length > 1 ? null : ladders(country)}
		</>
	);
}
