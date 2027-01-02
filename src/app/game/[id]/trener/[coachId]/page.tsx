import { TRPCError } from "@trpc/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { HintTh } from "~/components/ui/hint";
import { NationFlag } from "~/components/ui/nation-flag";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { Panel } from "~/components/ui/panel";
import type { GoalId } from "~/engine/board-goal";
import { CUP_RULES } from "~/engine/cups";
import type { ClubMove } from "~/engine/season-transition";
import {
	cupKeyOf,
	cupStageKey,
	leagueKeyOf,
	leagueShortKeyOf,
} from "~/i18n/labels";
import { nationalityCode, nationalityLabel } from "~/i18n/nationality";
import { clubCountryOf } from "~/server/game/dashboard-data";
import { api } from "~/trpc/server";
import { BoardGoal, outcomeClass } from "../../_components/board-goal";
import { ClubBadge } from "../../_components/club-badge";
import { RankChange } from "../../_components/coach-ranking-table";
import { ClubNation } from "../../_components/country-name";
import { FormStrip } from "../../_components/form-strip";
import {
	deltaClass,
	deltaFormat,
	effectClass,
	effectFormat,
	roundPoints,
} from "../../_components/points-format";
import { ratingClass } from "../../_components/rating";

export const dynamic = "force-dynamic";

const MAX_INT = 2147483647;

const th = "px-1.5 py-1 text-left font-semibold";
const thRight = "px-1.5 py-1 text-right font-semibold";
const td = "px-1.5 py-1 text-left";
const tdRight = "px-1.5 py-1 text-right tabular-nums";

export default async function CoachDashboardPage({
	params,
}: {
	params: Promise<{ id: string; coachId: string }>;
}) {
	const { id, coachId: coachParam } = await params;
	if (!/^[1-9]\d*$/.test(id) || !/^[1-9]\d*$/.test(coachParam)) notFound();
	const gameId = Number(id);
	const coachId = Number(coachParam);
	// Postgres integer range, as in the router's zod schema: larger ids are a 404, not a 500.
	if (gameId > MAX_INT || coachId > MAX_INT) notFound();

	// The AI finished an abandoned match: the round screen shows the notice.
	const { settled } = await api.match.settle({ gameId });
	if (settled) redirect(`/game/${gameId}`);

	let data: Awaited<ReturnType<typeof api.game.coach>>;
	try {
		data = await api.game.coach({ gameId, coachId });
	} catch (e) {
		if (e instanceof TRPCError && e.code === "NOT_FOUND") notFound();
		throw e;
	}
	const t = await getTranslations("coach");
	const hint = await getTranslations("columnHint");
	const tc = await getTranslations("common");
	const tl = await getTranslations("career.league");
	const tg = await getTranslations("goal");
	const tm = await getTranslations("history.move");
	const tr = await getTranslations("ranking");
	const tn = await getTranslations("player.nation");
	const tcup = await getTranslations("round.cup");
	const tls = await getTranslations("career.leagueShort");
	const trec = await getTranslations("records");
	const locale = await getLocale();
	const format = await getFormatter();
	const { status, ranking } = data;
	const num = (v: number, digits: number) =>
		format.number(v, {
			minimumFractionDigits: digits,
			maximumFractionDigits: digits,
		});
	const { upsets: cupUpsets, runs: cupRuns } = data.cupRecords;
	const clubLink = (clubId: number, name: React.ReactNode) => (
		<Link
			className="text-link hover:underline"
			href={`/game/${id}/klub/${clubId}`}
		>
			{name}
		</Link>
	);
	const leagueShort = (leagueApiId: number | null) => {
		const key = leagueShortKeyOf(leagueApiId);
		return key ? ` (${tls(key)})` : "";
	};
	const leagueShortName = (leagueApiId: number | null) => {
		const key = leagueShortKeyOf(leagueApiId);
		return key ? tls(key) : "–";
	};
	const signed = (v: number) => format.number(v, deltaFormat(v));
	const leagueName = (leagueApiId: number, fallback: string) => {
		const key = leagueKeyOf(leagueApiId);
		return key ? tl(key) : fallback;
	};
	const GOAL_IDS: readonly GoalId[] = [
		"title",
		"topFour",
		"promotion",
		"europe",
		"playoffs",
		"topSix",
		"upperHalf",
		"midTable",
		"survival",
	];
	const goalName = (goal: string) => {
		const found = GOAL_IDS.find((g) => g === goal);
		return found ? tg(`id.${found}`) : goal;
	};
	const moveName = (move: ClubMove["kind"] | null) => tm(move ?? "stayed");

	const tile = (label: string, value: React.ReactNode, hint?: string) => (
		<Panel>
			<div className="text-muted-foreground text-xs">{label}</div>
			<div className="text-xl font-bold tabular-nums">{value}</div>
			{hint ? <div className="text-foreground text-xs">{hint}</div> : null}
		</Panel>
	);
	const empty = (text: string) => <p className="text-foreground">{text}</p>;
	const record = (label: string, value: React.ReactNode) => (
		<div className="border-border flex flex-wrap justify-between gap-x-3 border-t py-1">
			<dt className="text-muted-foreground">{label}</dt>
			<dd className="text-right font-semibold">{value}</dd>
		</div>
	);

	const natCode = nationalityCode(status.nationality);
	const nationName = status.nationality
		? (nationalityLabel(natCode, locale, {
				"GB-ENG": tn("GB-ENG"),
				"GB-SCT": tn("GB-SCT"),
				"GB-WLS": tn("GB-WLS"),
				"GB-NIR": tn("GB-NIR"),
			}) ?? status.nationality)
		: null;

	const hasRecords = data.matchCount > 0;
	const best = data.bestLeaguePlace;
	const table = status.table;

	return (
		<PageShell className="flex min-h-screen flex-col items-center gap-8 px-4 py-10">
			<div className="w-full max-w-3xl">
				<BackLink href={`/game/${id}`}>{tc("backToRound")}</BackLink>
				<div className="mt-2 flex flex-wrap items-center gap-3">
					<h1 className="text-3xl font-extrabold">
						{status.name || tr("unnamedCoach")}
					</h1>
					<span
						className={`rounded px-2 py-0.5 text-xs font-bold ${
							status.isHuman
								? "bg-highlight text-foreground"
								: "bg-surface-muted"
						}`}
					>
						{status.isHuman ? t("human") : t("ai")}
					</span>
				</div>
				{nationName || status.age !== null ? (
					<p className="text-muted-foreground mt-2 text-sm">
						{nationName ? (
							<>
								<NationFlag code={natCode} />{" "}
							</>
						) : null}
						{[
							nationName,
							status.age === null ? null : t("age", { age: status.age }),
						]
							.filter((x): x is string => x !== null)
							.join(" · ")}
					</p>
				) : null}
				{status.club === null ? (
					<p className="text-muted-foreground mt-2 font-semibold">
						{t("noClub")}
					</p>
				) : null}
				{status.club ? (
					<p className="mt-2 flex items-center gap-2 font-semibold">
						<ClubBadge
							clubId={status.club.id}
							code={status.club.code}
							logoUrl={status.club.logoUrl}
							name={status.club.name}
							size={28}
						/>
						<Link
							className="hover:underline"
							href={`/game/${id}/klub/${status.club.id}`}
						>
							{status.club.name}
						</Link>
					</p>
				) : null}
				{status.league ? (
					<p className="text-foreground flex flex-wrap gap-x-3">
						<span>
							{t("leagueLine", {
								league: leagueName(
									status.league.leagueApiId,
									status.league.name,
								),
								tier: status.league.tier,
							})}
						</span>
						<ClubNation country={clubCountryOf(status.league, null)} />
					</p>
				) : null}
				{table ? (
					<p className="text-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
						<span>
							{t("position", {
								position: table.position,
								clubs: table.clubs,
							})}
						</span>
						<span className="inline-flex items-center gap-2">
							<span className="text-muted-foreground">{t("formLabel")}</span>
							<FormStrip
								form={table.form}
								formMatches={table.formMatches}
								next={table.next}
								nextMatch={table.nextMatch}
							/>
						</span>
					</p>
				) : (
					<p className="text-foreground">{t("noTable")}</p>
				)}
			</div>

			<section className="grid w-full max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4">
				{tile(
					t("tiles.points"),
					format.number(roundPoints(status.points), {
						maximumFractionDigits: 1,
					}),
				)}
				{tile(
					t("tiles.rank"),
					status.rank === null ? (
						t("tiles.unranked")
					) : (
						<span className="flex items-baseline gap-2">
							<span>{status.rank}.</span>
							<span className="text-sm font-semibold">
								<RankChange change={status.rankChange} />
							</span>
						</span>
					),
				)}
				{tile(
					t("tiles.bestRank"),
					ranking.bestRank === null
						? t("tiles.unranked")
						: `${ranking.bestRank}.`,
					ranking.bestRankSeason === null
						? undefined
						: t("tiles.bestRankSeason", { season: ranking.bestRankSeason }),
				)}
				{tile(
					t("tiles.coachEffect"),
					<span className={effectClass(status.coachEffect)}>
						{format.number(status.coachEffect, effectFormat)}
					</span>,
				)}
			</section>

			{status.goal ? (
				<div className="w-full max-w-3xl">
					<BoardGoal goal={status.goal} />
				</div>
			) : null}

			<section className="w-full max-w-3xl">
				<h2 className="mb-2 text-xl font-bold">{t("records.title")}</h2>
				{hasRecords ? (
					<dl className="text-sm">
						{data.biggestWin
							? record(
									t("records.biggestWin"),
									t("records.match", {
										goalsFor: data.biggestWin.goalsFor,
										goalsAgainst: data.biggestWin.goalsAgainst,
										opponent: data.biggestWin.opponentName,
										season: data.biggestWin.seasonNo,
									}),
								)
							: record(t("records.biggestWin"), "—")}
						{data.biggestDefeat
							? record(
									t("records.biggestDefeat"),
									t("records.match", {
										goalsFor: data.biggestDefeat.goalsFor,
										goalsAgainst: data.biggestDefeat.goalsAgainst,
										opponent: data.biggestDefeat.opponentName,
										season: data.biggestDefeat.seasonNo,
									}),
								)
							: record(t("records.biggestDefeat"), "—")}
						{data.bestPointsWin
							? record(
									t("records.bestPointsWin"),
									t.rich("records.pointsWin", {
										opponent: data.bestPointsWin.opponentName,
										season: data.bestPointsWin.seasonNo,
										delta: signed(data.bestPointsWin.delta),
										d: (chunks) => (
											<span
												className={deltaClass(data.bestPointsWin?.delta ?? 0)}
											>
												{chunks}
											</span>
										),
									}),
								)
							: record(t("records.bestPointsWin"), "—")}
						{best && best.finalPlace !== null
							? record(
									t("records.bestLeaguePlace"),
									t("records.place", {
										place: best.finalPlace,
										league: leagueName(best.leagueApiId, best.competitionName),
										season: best.seasonNo,
									}),
								)
							: record(t("records.bestLeaguePlace"), "—")}
					</dl>
				) : (
					empty(t("records.none"))
				)}
			</section>

			<section className="w-full max-w-3xl">
				<h2 className="mb-2 text-xl font-bold">{t("players.title")}</h2>
				{data.topPlayers.length === 0 ? (
					empty(t("players.none"))
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead className="text-muted-foreground">
								<tr>
									<th className={th}>{t("players.name")}</th>
									<HintTh className={thRight} hint={hint("apps")}>
										{t("players.apps")}
									</HintTh>
									<HintTh className={thRight} hint={hint("avgRating")}>
										{t("players.rating")}
									</HintTh>
									<th className={thRight}>{t("players.goals")}</th>
									<th className={thRight}>{t("players.assists")}</th>
								</tr>
							</thead>
							<tbody>
								{data.topPlayers.map((p) => (
									<tr className="border-border border-t" key={p.playerId}>
										<td className={td}>
											<Link
												className="hover:underline"
												href={`/game/${id}/pilkarz/${p.playerId}`}
											>
												{p.name}
											</Link>
										</td>
										<td className={tdRight}>{p.apps}</td>
										<td className={tdRight}>
											<span
												className={`text-surface inline-block rounded-sm px-1.5 font-bold ${ratingClass(p.avgTenths / 10, false)}`}
											>
												{num(p.avgTenths / 10, 1)}
											</span>
										</td>
										<td className={tdRight}>{p.goals}</td>
										<td className={tdRight}>{p.assists}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</section>

			<section className="w-full max-w-3xl">
				<h2 className="mb-2 text-xl font-bold">{t("seasons.title")}</h2>
				{data.seasons.length === 0 ? (
					empty(t("seasons.none"))
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead className="text-muted-foreground">
								<tr>
									<th className={th}>{t("seasons.season")}</th>
									<th className={th}>{t("seasons.league")}</th>
									<th className={thRight}>{t("seasons.place")}</th>
									<HintTh className={th} hint={hint("goal")}>
										{t("seasons.goal")}
									</HintTh>
									<HintTh className={th} hint={hint("outcome")}>
										{t("seasons.outcome")}
									</HintTh>
									<HintTh className={th} hint={hint("move")}>
										{t("seasons.move")}
									</HintTh>
								</tr>
							</thead>
							<tbody>
								{data.seasons.map((s) => (
									<tr className="border-border border-t" key={s.seasonNo}>
										<td className={`${td} tabular-nums`}>{s.seasonNo}</td>
										<td className={td}>
											{leagueName(s.leagueApiId, s.competitionName)}
										</td>
										<td className={tdRight}>{s.finalPlace ?? "–"}</td>
										<td className={td}>{goalName(s.goal)}</td>
										<td className={td}>
											{s.outcome ? (
												<span className={outcomeClass(s.outcome)}>
													{tg(`outcome.${s.outcome}`)}
												</span>
											) : (
												"–"
											)}
										</td>
										<td className={td}>
											{s.finalPlace === null ? "–" : moveName(s.move)}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</section>

			<section className="w-full max-w-3xl">
				<h2 className="mb-2 text-xl font-bold">{t("spells.title")}</h2>
				{data.spells.length === 0 ? (
					empty(t("spells.none"))
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead className="text-muted-foreground">
								<tr>
									<th className={th}>{t("spells.club")}</th>
									<th className={th}>{t("spells.from")}</th>
									<th className={th}>{t("spells.to")}</th>
									<HintTh className={th} hint={hint("spellEnd")}>
										{t("spells.end")}
									</HintTh>
								</tr>
							</thead>
							<tbody>
								{data.spells.map((s) => (
									<tr
										className="border-border border-t"
										key={`${s.clubId}-${s.fromSeason}`}
									>
										<td className={td}>
											<Link
												className="hover:underline"
												href={`/game/${id}/klub/${s.clubId}`}
											>
												{s.name}
											</Link>
										</td>
										<td className={`${td} tabular-nums`}>
											{t("spells.season", { season: s.fromSeason })}
										</td>
										<td className={`${td} tabular-nums`}>
											{s.toSeason === null
												? t("spells.current")
												: t("spells.season", { season: s.toSeason })}
										</td>
										<td className={td}>
											{s.endReason ? t(`spells.endReason.${s.endReason}`) : "–"}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</section>

			<section className="w-full max-w-3xl">
				<h2 className="mb-2 text-xl font-bold">{t("achievements.title")}</h2>
				{data.achievements.length === 0 &&
				cupUpsets.length === 0 &&
				cupRuns.length === 0
					? empty(t("achievements.none"))
					: null}
				{data.achievements.length > 0 ? (
					<ul className="text-sm">
						{data.achievements.map((a) => (
							<li
								className="border-border flex flex-wrap justify-between gap-x-3 border-t py-1"
								key={`${a.seasonNo}-${a.id}`}
							>
								<span className="font-semibold">
									{t(`achievements.id.${a.id}`, { value: a.value ?? 0 })}
									{a.leagueApiId !== undefined
										? ` — ${leagueName(a.leagueApiId, a.competitionName ?? "")}`
										: ""}
									{a.club ? ` — ${a.club.name}` : ""}
								</span>
								<span className="text-muted-foreground">
									{t("achievements.season", { season: a.seasonNo })}
								</span>
							</li>
						))}
					</ul>
				) : null}
				{cupUpsets.length > 0 ? (
					<>
						<h3 className="mt-3 mb-1 font-semibold">
							{t("achievements.cupUpsets")}
						</h3>
						<ul className="text-sm">
							{cupUpsets.map((u) => (
								<li
									className="border-border flex flex-wrap justify-between gap-x-3 border-t py-1"
									key={u.fixtureId}
								>
									<span>
										{t.rich("achievements.cupUpsetLine", {
											cup: tl(cupKeyOf(u.cup)),
											round: tcup(cupStageKey(u.cup, u.round)),
											winnerName: u.winner.name,
											loserName: u.loser.name,
											winnerLeague: leagueShortName(u.winner.leagueApiId),
											loserLeague: leagueShortName(u.loser.leagueApiId),
											score: `${u.score.winner}–${u.score.loser}${
												u.twoLegs ? ` ${trec("onAggregate")}` : ""
											}${u.extraTime ? ` ${trec("aet")}` : ""}${
												u.penalties
													? ` (${trec("pens", {
															winner: u.penalties.winner,
															loser: u.penalties.loser,
														})})`
													: ""
											}`,
											winner: (chunks) => clubLink(u.winner.clubId, chunks),
											loser: (chunks) => clubLink(u.loser.clubId, chunks),
										})}
									</span>
									<span className="text-muted-foreground">
										{t("achievements.season", { season: u.seasonNo })}
									</span>
								</li>
							))}
						</ul>
					</>
				) : null}
				{cupRuns.length > 0 ? (
					<>
						<h3 className="mt-3 mb-1 font-semibold">
							{t("achievements.cupRuns")}
						</h3>
						<ul className="text-sm">
							{cupRuns.map((r) => (
								<li
									className="border-border flex flex-wrap justify-between gap-x-3 border-t py-1"
									key={r.cup}
								>
									<span>
										<span className="font-semibold">
											{tl(cupKeyOf(r.cup))}:{" "}
											{r.stage > CUP_RULES[r.cup].rounds
												? trec("winner")
												: tcup(cupStageKey(r.cup, r.stage))}
										</span>
										{" — "}
										{clubLink(r.club.clubId, r.club.name)}
										{t("achievements.cupRunTier", {
											tier: r.tier,
											league: leagueShort(r.leagueApiId),
										})}
										{r.times > 1 ? ` ${trec("times", { count: r.times })}` : ""}
									</span>
									<span className="text-muted-foreground">
										{t("achievements.season", { season: r.seasonNo })}
									</span>
								</li>
							))}
						</ul>
					</>
				) : null}
			</section>
		</PageShell>
	);
}
