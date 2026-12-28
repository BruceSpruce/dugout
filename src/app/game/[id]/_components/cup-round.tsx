// A cup on the round screen and in the season summary: the matches of a round, the results
// of the last played round (aet and penalties, also a 90' + penalties result; under a second leg the
// first one, once it is played the aggregate) and the final with its winner. No state: renders on the server.

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Panel } from "~/components/ui/panel";
import type { CupId } from "~/engine/world-calendar";
import { cupFinalKey, cupKeyOf } from "~/i18n/labels";
import type { CupMatchView } from "~/server/game/round-screen";
import type { SummaryCup } from "~/server/game/season-summary";
import { LeagueBadge } from "./league-badge";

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

/** The first leg before a second leg `match`, with the sides as it was played; nothing without one. */
export function FirstLeg({ match }: { match: CupMatchView }) {
	const t = useTranslations("round.cup");
	if (!match.firstLeg) return null;
	return (
		<>
			{t("firstLeg", {
				home: match.away,
				homeGoals: match.firstLeg.away,
				awayGoals: match.firstLeg.home,
				away: match.home,
			})}
		</>
	);
}

function MatchLine({
	match,
	userClubId,
	gameId,
}: {
	match: CupMatchView;
	userClubId: number;
	gameId?: number;
}) {
	const t = useTranslations("round.playoffs");
	const tm = useTranslations("match");
	const { result, firstLeg } = match;
	const own =
		match.homeClubId === userClubId || match.awayClubId === userClubId;
	// Penalties without extra time (a cup match ends at 90') are shown as well.
	const status = result
		? [
				result.extraTime ? t("aet") : null,
				result.penalties ? t("pens", result.penalties) : null,
			]
				.filter((x) => x !== null)
				.join(", ")
		: "";
	return (
		<li
			className={`border-border grid grid-cols-[1fr_3.5rem_1fr] items-center gap-x-2 border-t px-1.5 py-1 ${own ? "bg-highlight" : ""}`}
		>
			<span className="text-right">
				<LeagueBadge leagueApiId={match.homeLeagueApiId} />
				<ClubName
					club={{ clubId: match.homeClubId, name: match.home }}
					gameId={gameId}
				/>
			</span>
			<span className="text-center font-bold tabular-nums">
				{result ? `${result.homeGoals}:${result.awayGoals}` : "–"}
			</span>
			<span>
				<ClubName
					club={{ clubId: match.awayClubId, name: match.away }}
					gameId={gameId}
				/>
				<LeagueBadge leagueApiId={match.awayLeagueApiId} />
			</span>
			{status ? (
				<span className="text-warning col-span-3 text-center text-xs">
					{status}
				</span>
			) : null}
			{firstLeg ? (
				<span className="text-muted-foreground col-span-3 text-center text-xs tabular-nums">
					{result ? (
						tm("aggregate", {
							home: result.homeGoals + firstLeg.home,
							away: result.awayGoals + firstLeg.away,
						})
					) : (
						<FirstLeg match={match} />
					)}
				</span>
			) : null}
		</li>
	);
}

/** One block of cup matches under a heading: the round's fixtures or the last round's results. */
export function CupMatches({
	title,
	matches,
	userClubId,
	gameId,
	cup,
}: {
	title: string;
	matches: CupMatchView[];
	userClubId: number;
	gameId?: number;
	/** The cup whose name heads the block; none on the cup screen, which has its own tabs. */
	cup?: CupId;
}) {
	const tl = useTranslations("career.league");
	return (
		<section className="w-full max-w-3xl">
			{cup !== undefined ? (
				<h2 className="mb-2 text-xl font-bold">{tl(cupKeyOf(cup))}</h2>
			) : null}
			<Panel className="text-sm">
				<h3 className="text-muted-foreground mb-1">{title}</h3>
				<ul>
					{matches.map((m) => (
						<MatchLine
							gameId={gameId}
							key={m.fixtureId}
							match={m}
							userClubId={userClubId}
						/>
					))}
				</ul>
			</Panel>
		</section>
	);
}

/** The season's cup final and its winner (season summary). */
export function CupFinalSummary({
	cup,
	userClubId,
	gameId,
}: {
	cup: SummaryCup;
	userClubId: number;
	gameId?: number;
}) {
	const tc = useTranslations("round.cup");
	const { final, winnerClubId } = cup;
	const winner = [final.home, final.away].find(
		(c) => c.clubId === winnerClubId,
	);
	const { result } = final;
	const penalties =
		result.homePens !== null && result.awayPens !== null
			? { home: result.homePens, away: result.awayPens }
			: undefined;
	return (
		<div className="w-full max-w-3xl">
			<CupMatches
				cup={final.cup}
				gameId={gameId}
				matches={[
					{
						fixtureId: final.fixtureId,
						homeClubId: final.home.clubId,
						awayClubId: final.away.clubId,
						home: final.home.name,
						away: final.away.name,
						homeLeagueApiId: final.homeLeagueApiId,
						awayLeagueApiId: final.awayLeagueApiId,
						result: {
							homeGoals: result.homeGoals,
							awayGoals: result.awayGoals,
							extraTime: result.extraTime,
							...(penalties ? { penalties } : {}),
						},
					},
				]}
				title={tc(cupFinalKey(final.cup))}
				userClubId={userClubId}
			/>
			{winner ? (
				<p className="mt-2 font-bold">{tc("winner", { club: winner.name })}</p>
			) : null}
		</div>
	);
}
