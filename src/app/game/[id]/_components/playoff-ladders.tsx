// Play-off ladders of every league in the flashscore style: one line per match with its score and
// status, the aggregate under each tie. Shared by the round screen, the end-of-season screen and
// the season summary. No state: renders on the server.

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Panel } from "~/components/ui/panel";
import { leagueKeyOf } from "~/i18n/labels";
import type {
	SummaryPlayoff,
	SummaryPlayoffMatch,
} from "~/server/game/season-summary";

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
	userClubId,
	gameId,
}: {
	match: SummaryPlayoffMatch;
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

function Ladder({
	ladder,
	userClubId,
	gameId,
}: {
	ladder: SummaryPlayoff;
	userClubId: number;
	gameId?: number;
}) {
	const t = useTranslations("round.playoffs");
	const tl = useTranslations("career.league");
	const key = leagueKeyOf(ladder.leagueApiId);
	const { semis, final } = ladder;
	const winner = final
		? [final.home, final.away].find((c) => c.clubId === final.winnerClubId)
		: undefined;
	return (
		<Panel className="text-sm">
			<h3 className="mb-2 text-base font-bold">
				{key ? tl(key) : String(ladder.leagueApiId)}
			</h3>
			<h4 className="text-muted-foreground">{t("semis")}</h4>
			{semis.map((tie) => {
				const first = tie.legs[0];
				if (!first) return null;
				const through = [first.home, first.away].find(
					(c) => c.clubId === tie.winnerClubId,
				);
				return (
					<div className="mb-2" key={first.fixtureId}>
						<ul>
							{tie.legs.map((m) => (
								<MatchLine
									gameId={gameId}
									key={m.fixtureId}
									match={m}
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
						{through ? (
							<p className="text-center font-bold">
								{t("toFinal", { club: through.name })}
							</p>
						) : null}
					</div>
				);
			})}
			<h4 className="text-muted-foreground">
				{t("final")} ({t("neutral")})
			</h4>
			{final ? (
				<>
					<ul>
						<MatchLine gameId={gameId} match={final} userClubId={userClubId} />
					</ul>
					{winner ? (
						<p className="text-center font-bold">
							{t("promoted", { club: winner.name })}
						</p>
					) : null}
				</>
			) : (
				<p className="text-muted-foreground">{t("finalPending")}</p>
			)}
		</Panel>
	);
}

export function PlayoffLadders({
	ladders,
	userClubId,
	gameId,
}: {
	ladders: SummaryPlayoff[];
	userClubId: number;
	gameId?: number;
}) {
	const t = useTranslations("round.playoffs");
	return (
		<section className="flex w-full max-w-3xl flex-col gap-3">
			<h2 className="text-xl font-bold">{t("title")}</h2>
			{ladders.map((l) => (
				<Ladder
					gameId={gameId}
					key={l.leagueApiId}
					ladder={l}
					userClubId={userClubId}
				/>
			))}
		</section>
	);
}
