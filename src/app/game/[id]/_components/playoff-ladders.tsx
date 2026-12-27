// The play-offs of a career in the flashscore style, one country at a time: a ladder per league (in
// Spain also two paths and the lists of one common draw), one line per match with its score and
// status, the aggregate under each tie. Shared by the round screen, the end-of-season screen and
// the season summary. No state: renders on the server.

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Panel } from "~/components/ui/panel";
import { type CareerCountry, careerLeagueOf } from "~/engine/career-leagues";
import { isSingleFinal, playoffRoundsOf } from "~/engine/world-calendar";
import { leagueKeyOf } from "~/i18n/labels";
import type {
	SummaryPlayoff,
	SummaryPlayoffMatch,
	SummaryPlayoffTie,
} from "~/server/game/season-summary";
import { CountryTabs } from "./country-tabs";
import { groupByCountry } from "./league-countries";
import { type PlayoffCard, playoffCards } from "./playoff-cards";

function ClubName({
	club,
	gameId,
}: {
	club: { clubId: number; name: string };
	gameId?: number;
}) {
	if (gameId === undefined) return <>{club.name}</>;
	return (
		<Link
			className="hover:underline"
			href={`/game/${gameId}/klub/${club.clubId}`}
		>
			{club.name}
		</Link>
	);
}

function MatchLine({
	match,
	note,
	userClubId,
	gameId,
}: {
	match: SummaryPlayoffMatch;
	/** What else decided the tie, after extra time and penalties. */
	note?: string;
	userClubId: number;
	gameId?: number;
}) {
	const t = useTranslations("round.playoffs");
	const { home, away, result } = match;
	const own = home.clubId === userClubId || away.clubId === userClubId;
	const status = result
		? [
				result.extraTime ? t("aet") : null,
				result.penalties ? t("pens", result.penalties) : null,
				note ?? null,
			]
				.filter((x) => x !== null)
				.join(", ")
		: "";
	return (
		<li
			className={`border-border grid grid-cols-[1fr_3.5rem_1fr] items-center gap-x-2 border-t px-1.5 py-1 ${own ? "bg-highlight" : ""}`}
		>
			<span className="text-right">
				<ClubName club={home} gameId={gameId} />
			</span>
			<span className="text-center font-bold tabular-nums">
				{result ? `${result.homeGoals}:${result.awayGoals}` : "–"}
			</span>
			<span>
				<ClubName club={away} gameId={gameId} />
			</span>
			{status ? (
				<span className="text-warning col-span-3 text-center text-xs">
					{status}
				</span>
			) : null}
		</li>
	);
}

/** The name of a card: its league, the path or tier of a Spanish draw, or the play-out. */
export function PlayoffCardTitle({ card }: { card: PlayoffCard<unknown> }) {
	const t = useTranslations("round.playoffs");
	const tl = useTranslations("career.league");
	if (card.kind === "path") return t("path", { path: card.path });
	if (card.kind === "list") return t("segundaFederacion");
	if (card.kind === "playout") return t("playout.title");
	const key = leagueKeyOf(card.leagueApiId);
	return key ? tl(key) : String(card.leagueApiId);
}

type TieKind = "semi" | "final" | "playout";

/** Both legs of a tie, the aggregate and who went through. */
function Tie({
	tie,
	kind,
	userClubId,
	heldBack,
	gameId,
}: {
	tie: SummaryPlayoffTie;
	kind: TieKind;
	userClubId: number;
	heldBack: readonly number[];
	gameId?: number;
}) {
	const t = useTranslations("round.playoffs");
	const first = tie.legs[0];
	if (!first) return null;
	const winner = [first.home, first.away].find(
		(c) => c.clubId === tie.winnerClubId,
	);
	const outcome =
		kind === "semi"
			? "toFinal"
			: kind === "playout"
				? "playout.safe"
				: winner && heldBack.includes(winner.clubId)
					? "wonHeldBack"
					: "promoted";
	return (
		<div className="mb-2">
			<ul>
				{tie.legs.map((m, i) => (
					<MatchLine
						gameId={gameId}
						key={m.fixtureId}
						match={m}
						note={i === 1 && tie.byPosition ? t("byPosition") : undefined}
						userClubId={userClubId}
					/>
				))}
			</ul>
			{tie.aggregate ? (
				<p className="text-muted-foreground text-center tabular-nums">
					{t("aggregate", {
						home: first.home.name,
						homeGoals: tie.aggregate.home,
						awayGoals: tie.aggregate.away,
						away: first.away.name,
					})}
				</p>
			) : null}
			{winner ? (
				<p className="text-center font-bold">
					{t(outcome, { club: winner.name })}
				</p>
			) : null}
		</div>
	);
}

function Card({
	card,
	userClubId,
	heldBack,
	gameId,
}: {
	card: PlayoffCard<SummaryPlayoff>;
	userClubId: number;
	heldBack: readonly number[];
	gameId?: number;
}) {
	const t = useTranslations("round.playoffs");
	const semis = card.items.flatMap((l) => l.semis);
	const finals = card.items.flatMap((l) => (l.finalTie ? [l.finalTie] : []));
	const single = card.items[0]?.final ?? null;
	const country = careerLeagueOf(card.leagueApiId).country;
	const oneMatch = isSingleFinal(playoffRoundsOf(country), country);
	const winner = single
		? [single.home, single.away].find((c) => c.clubId === single.winnerClubId)
		: undefined;
	const ties = (list: SummaryPlayoffTie[], kind: TieKind) =>
		list.map((tie) => (
			<Tie
				gameId={gameId}
				heldBack={heldBack}
				key={tie.legs[0]?.fixtureId}
				kind={kind}
				tie={tie}
				userClubId={userClubId}
			/>
		));
	return (
		<Panel className="text-sm">
			<h3 className="mb-2 text-base font-bold">
				<PlayoffCardTitle card={card} />
			</h3>
			{card.kind === "playout" ? (
				<>
					<p className="text-muted-foreground">{t("playout.note")}</p>
					{ties(semis, "playout")}
				</>
			) : (
				<>
					<h4 className="text-muted-foreground">{t("semis")}</h4>
					{ties(semis, "semi")}
					<h4 className="text-muted-foreground">
						{card.kind === "list"
							? t("finals")
							: oneMatch
								? `${t("final")} (${t("neutral")})`
								: t("final")}
					</h4>
					{single ? (
						<>
							<ul>
								<MatchLine
									gameId={gameId}
									match={single}
									userClubId={userClubId}
								/>
							</ul>
							{winner ? (
								<p className="text-center font-bold">
									{t("promoted", { club: winner.name })}
								</p>
							) : null}
						</>
					) : finals.length > 0 ? (
						ties(finals, "final")
					) : (
						<p className="text-muted-foreground">
							{card.kind === "list" ? t("finalsPending") : t("finalPending")}
						</p>
					)}
				</>
			)}
		</Panel>
	);
}

export function PlayoffLadders({
	ladders,
	userClubId,
	country,
	picker = true,
	heldBack = [],
	gameId,
}: {
	ladders: SummaryPlayoff[];
	userClubId: number;
	/** The country open at first, when the play-offs of several are shown. */
	country?: CareerCountry;
	/** false = the ladders of one country, under a picker of the parent. */
	picker?: boolean;
	/** Reserve teams that won their final but may not go up (Spain, known at the season end). */
	heldBack?: readonly number[];
	gameId?: number;
}) {
	const t = useTranslations("round.playoffs");
	const cards = (list: SummaryPlayoff[]) =>
		playoffCards(list).map((card) => (
			<Card
				card={card}
				gameId={gameId}
				heldBack={heldBack}
				key={card.key}
				userClubId={userClubId}
			/>
		));
	return (
		<section className="flex w-full max-w-3xl flex-col gap-3">
			<h2 className="text-xl font-bold">{t("title")}</h2>
			{picker ? (
				<CountryTabs
					countries={groupByCountry(ladders).map((c) => ({
						country: c.country,
						content: cards(c.leagues),
					}))}
					defaultValue={country}
					panelClassName="flex flex-col gap-3"
				/>
			) : (
				cards(ladders)
			)}
		</section>
	);
}
