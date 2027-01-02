import { TRPCError } from "@trpc/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { HintTh } from "~/components/ui/hint";
import { NationFlag } from "~/components/ui/nation-flag";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { Panel } from "~/components/ui/panel";
import { cupKeyOf, cupRoundKey, leagueKeyOf } from "~/i18n/labels";
import { nationalityCode, nationalityLabel } from "~/i18n/nationality";
import type { Leader } from "~/server/game/club-dashboard";
import { api } from "~/trpc/server";
import { ClubBadge } from "../../_components/club-badge";
import { FormStrip } from "../../_components/form-strip";
import { LeagueTable } from "../../_components/league-table";
import { ratingClass } from "../../_components/rating";
import { TransfersTable } from "../../transfery/_components/transfers-table";
import { ClubSquad } from "./_components/club-squad";
import { GenerationsTable } from "./_components/generations-table";

export const dynamic = "force-dynamic";

const MAX_INT = 2147483647;

const th = "px-1.5 py-1 text-left font-semibold";
const thRight = "px-1.5 py-1 text-right font-semibold";
const td = "px-1.5 py-1 text-left";
const tdRight = "px-1.5 py-1 text-right tabular-nums";

const OUTCOME_CLASS = {
	W: "text-success",
	D: "text-warning",
	L: "text-danger",
} as const;

export default async function ClubDashboardPage({
	params,
}: {
	params: Promise<{ id: string; clubId: string }>;
}) {
	const { id, clubId: clubParam } = await params;
	if (!/^[1-9]\d*$/.test(id) || !/^[1-9]\d*$/.test(clubParam)) notFound();
	const gameId = Number(id);
	const clubId = Number(clubParam);
	// Postgres integer range, as in the router's zod schema: larger ids are a 404, not a 500.
	if (gameId > MAX_INT || clubId > MAX_INT) notFound();

	// The AI finished an abandoned match: the round screen shows the notice.
	const { settled } = await api.match.settle({ gameId });
	if (settled) redirect(`/game/${gameId}`);

	let data: Awaited<ReturnType<typeof api.game.club>>;
	try {
		data = await api.game.club({ gameId, clubId });
	} catch (e) {
		if (e instanceof TRPCError && e.code === "NOT_FOUND") notFound();
		throw e;
	}
	const t = await getTranslations("club");
	const hint = await getTranslations("columnHint");
	const tco = await getTranslations("coach");
	const tc = await getTranslations("common");
	const tl = await getTranslations("career.league");
	const tm = await getTranslations("history.move");
	const tp = await getTranslations("round.playoffs");
	const tcup = await getTranslations("round.cup");
	const tr = await getTranslations("ranking");
	const tn = await getTranslations("player.nation");
	const locale = await getLocale();
	const format = await getFormatter();
	const {
		header,
		table,
		leagueTable,
		fixtures,
		squad,
		leaders,
		transfers,
		generations,
		seasons,
		coaches,
	} = data;
	const ttr = await getTranslations("transfers");
	const countryCode = nationalityCode(header.country);
	const country = nationalityLabel(countryCode, locale, {
		"GB-ENG": tn("GB-ENG"),
		"GB-SCT": tn("GB-SCT"),
		"GB-WLS": tn("GB-WLS"),
		"GB-NIR": tn("GB-NIR"),
	});
	const num = (v: number, digits: number) =>
		format.number(v, {
			minimumFractionDigits: digits,
			maximumFractionDigits: digits,
		});
	const leagueName = (leagueApiId: number, fallback: string) => {
		const key = leagueKeyOf(leagueApiId);
		return key ? tl(key) : fallback;
	};
	const clubLink = (clubId: number, name: string) => (
		<Link className="hover:underline" href={`/game/${id}/klub/${clubId}`}>
			{name}
		</Link>
	);
	const currentPoints = seasons.find(
		(s) => s.seasonNo === header.seasonNo,
	)?.points;

	const tile = (label: string, value: React.ReactNode, hint?: string) => (
		<Panel>
			<div className="text-muted-foreground text-xs">{label}</div>
			<div className="text-xl font-bold tabular-nums">{value}</div>
			{hint ? <div className="text-foreground text-xs">{hint}</div> : null}
		</Panel>
	);
	const empty = (text: string) => <p className="text-foreground">{text}</p>;
	const ratingBox = (tenths: number) => (
		<span
			className={`text-surface inline-block rounded-sm px-1.5 font-bold ${ratingClass(tenths / 10, false)}`}
		>
			{num(tenths / 10, 1)}
		</span>
	);
	const leaderList = (
		title: string,
		list: Leader[],
		value: (l: Leader) => React.ReactNode,
	) => (
		<Panel>
			<h3 className="mb-1 font-bold">{title}</h3>
			{list.length === 0 ? (
				empty(t("leaders.none"))
			) : (
				<ol className="text-sm">
					{list.map((l) => (
						<li
							className="border-border flex justify-between gap-3 border-t py-1"
							key={l.playerId}
						>
							<span className="truncate">
								<Link
									className="hover:underline"
									href={`/game/${id}/pilkarz/${l.playerId}`}
								>
									{l.name}
								</Link>
							</span>
							<span className="font-semibold tabular-nums">{value(l)}</span>
						</li>
					))}
				</ol>
			)}
		</Panel>
	);

	return (
		<PageShell className="flex min-h-screen flex-col items-center gap-8 px-4 py-10">
			<div className="w-full max-w-3xl">
				<BackLink href={`/game/${id}`}>{tc("backToRound")}</BackLink>
				<div className="mt-2 flex flex-wrap items-center gap-3">
					<ClubBadge
						clubId={header.clubId}
						code={header.code}
						logoUrl={header.logoUrl}
						name={header.name}
						size={40}
					/>
					<h1 className="text-3xl font-extrabold">{header.name}</h1>
				</div>
				{header.league ? (
					<p className="text-foreground mt-2">
						{tco("leagueLine", {
							league: leagueName(header.league.leagueApiId, header.league.name),
							tier: header.league.tier,
						})}
					</p>
				) : country ? (
					// A club of the European pool plays no league: its country says where it is from.
					<p className="text-foreground mt-2 flex items-center gap-2">
						<NationFlag code={countryCode} />
						{country}
					</p>
				) : null}
				<p className="text-foreground flex flex-wrap items-center gap-2">
					<span className="text-muted-foreground">{t("coach")}</span>
					{header.coach ? (
						<>
							<Link
								className="font-semibold hover:underline"
								href={`/game/${id}/trener/${header.coach.coachId}`}
							>
								{header.coach.name || tr("unnamedCoach")}
							</Link>
							<span
								className={`rounded px-2 py-0.5 text-xs font-bold ${
									header.coach.isHuman
										? "bg-highlight text-foreground"
										: "bg-surface-muted"
								}`}
							>
								{header.coach.isHuman ? tco("human") : tco("ai")}
							</span>
						</>
					) : (
						// A vacancy (held by the user's job offer): no coach.
						<span>{t("noCoach")}</span>
					)}
				</p>
				{table ? (
					<p className="text-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
						<span>
							{tco("position", {
								position: table.position,
								clubs: table.clubs,
							})}
						</span>
						<span className="inline-flex items-center gap-2">
							<span className="text-muted-foreground">{tco("formLabel")}</span>
							<FormStrip
								form={table.form}
								formMatches={table.formMatches}
								next={table.next}
								nextMatch={table.nextMatch}
							/>
						</span>
					</p>
				) : (
					<p className="text-foreground">{tco("noTable")}</p>
				)}
			</div>

			<section className="grid w-full max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4">
				{tile(t("tiles.strength"), num(header.strength, 1))}
				{tile(
					t("tiles.strengthRank"),
					header.strengthRank
						? t("tiles.rankOf", {
								rank: header.strengthRank.rank,
								clubs: header.strengthRank.clubs,
							})
						: "—",
				)}
				{tile(
					t("tiles.position"),
					table
						? t("tiles.rankOf", { rank: table.position, clubs: table.clubs })
						: "—",
				)}
				{tile(
					t("tiles.points"),
					currentPoints === undefined ? "—" : format.number(currentPoints),
				)}
			</section>

			{leagueTable ? (
				<section className="w-full max-w-3xl">
					<h2 className="mb-2 text-xl font-bold">{t("table.title")}</h2>
					<LeagueTable
						gameId={gameId}
						standings={leagueTable.standings}
						userClubId={header.clubId}
						zones={leagueTable.zones}
					/>
				</section>
			) : null}

			<section className="w-full max-w-3xl">
				<h2 className="mb-2 text-xl font-bold">{t("fixtures.title")}</h2>
				{fixtures.length === 0 ? (
					empty(t("fixtures.none"))
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead className="text-muted-foreground">
								<tr>
									<HintTh className={thRight} hint={hint("fixtureStep")}>
										{t("fixtures.step")}
									</HintTh>
									<th className={th}>{t("fixtures.venue")}</th>
									<th className={th}>{t("fixtures.opponent")}</th>
									<th className={thRight}>{t("fixtures.score")}</th>
								</tr>
							</thead>
							<tbody>
								{fixtures.map((f) => {
									const r = f.result;
									const marks = r
										? [
												r.extraTime ? tp("aet") : null,
												r.pens
													? tp("pens", {
															home: r.pens.for,
															away: r.pens.against,
														})
													: null,
											].filter((x) => x !== null)
										: [];
									return (
										<tr className="border-border border-t" key={f.fixtureId}>
											<td className={tdRight}>
												{f.stage === "cup" && f.cup !== null
													? tcup("label", {
															cup: tl(cupKeyOf(f.cup)),
															round: tcup(cupRoundKey(f.cup, f.round)),
														})
													: f.playoffStage
														? tp("label", {
																id: f.playoffStage,
																stage: tp(`stage.${f.playoffStage}`),
															})
														: f.step}
											</td>
											<td className={td}>
												{f.home ? t("fixtures.home") : t("fixtures.away")}
											</td>
											<td className={td}>
												{clubLink(f.opponentClubId, f.opponentName)}
											</td>
											<td className={tdRight}>
												{r ? (
													<span
														className={`font-bold ${OUTCOME_CLASS[r.outcome]}`}
													>
														{tc(`table.result.${r.outcome}`)} {r.goalsFor}:
														{r.goalsAgainst}
														{marks.length > 0 ? ` (${marks.join(", ")})` : ""}
													</span>
												) : (
													"–"
												)}
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				)}
			</section>

			<section className="w-full max-w-4xl">
				<h2 className="mb-2 text-xl font-bold">{t("squad.title")}</h2>
				{squad.length === 0 ? (
					empty(t("squad.none"))
				) : (
					<ClubSquad gameId={gameId} squad={squad} />
				)}
			</section>

			{transfers.arrivals.length + transfers.departures.length > 0 ? (
				<section className="w-full max-w-3xl">
					<h2 className="mb-2 text-xl font-bold">
						{ttr("season", { season: header.seasonNo })}
					</h2>
					{transfers.arrivals.length > 0 ? (
						<>
							<h3 className="text-muted-foreground font-semibold">
								{ttr("arrivals")}
							</h3>
							<TransfersTable
								columns={["player", "position", "window", "from", "price"]}
								gameId={gameId}
								rows={transfers.arrivals}
							/>
						</>
					) : null}
					{transfers.departures.length > 0 ? (
						<>
							<h3 className="text-muted-foreground mt-3 font-semibold">
								{ttr("departures")}
							</h3>
							<TransfersTable
								columns={["player", "position", "window", "to", "income"]}
								gameId={gameId}
								rows={transfers.departures}
							/>
						</>
					) : null}
				</section>
			) : null}

			{generations.joined.length + generations.retired.length > 0 ? (
				<section className="w-full max-w-3xl">
					<h2 className="mb-2 text-xl font-bold">
						{t("generations.title", { season: header.seasonNo })}
					</h2>
					{generations.joined.length > 0 ? (
						<>
							<h3 className="text-muted-foreground font-semibold">
								{t("generations.joined")}
							</h3>
							<GenerationsTable
								gameId={gameId}
								kind="joined"
								rows={generations.joined}
							/>
						</>
					) : null}
					{generations.retired.length > 0 ? (
						<>
							<h3 className="text-muted-foreground mt-3 font-semibold">
								{t("generations.retired")}
							</h3>
							<GenerationsTable
								gameId={gameId}
								kind="retired"
								rows={generations.retired}
							/>
						</>
					) : null}
				</section>
			) : null}

			<section className="w-full max-w-3xl">
				<h2 className="mb-2 text-xl font-bold">{t("leaders.title")}</h2>
				<div className="grid gap-3 sm:grid-cols-3">
					{leaderList(t("leaders.scorers"), leaders.scorers, (l) => l.value)}
					{leaderList(
						t("leaders.assisters"),
						leaders.assisters,
						(l) => l.value,
					)}
					{leaderList(t("leaders.ratings"), leaders.ratings, (l) =>
						ratingBox(l.value),
					)}
				</div>
			</section>

			<section className="w-full max-w-3xl">
				<h2 className="mb-2 text-xl font-bold">{t("seasons.title")}</h2>
				{seasons.length === 0 ? (
					empty(t("seasons.none"))
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead className="text-muted-foreground">
								<tr>
									<th className={th}>{t("seasons.season")}</th>
									<th className={th}>{t("seasons.league")}</th>
									<th className={thRight}>{t("seasons.place")}</th>
									<HintTh className={thRight} hint={hint("tablePoints")}>
										{t("seasons.points")}
									</HintTh>
									<HintTh className={th} hint={hint("move")}>
										{t("seasons.move")}
									</HintTh>
									<th className={th}>{t("seasons.coach")}</th>
								</tr>
							</thead>
							<tbody>
								{seasons.map((s) => (
									<tr className="border-border border-t" key={s.seasonNo}>
										<td className={`${td} tabular-nums`}>{s.seasonNo}</td>
										<td className={td}>
											{t("seasons.leagueTier", {
												league: leagueName(s.leagueApiId, s.competitionName),
												tier: s.tier,
											})}
										</td>
										<td className={tdRight}>{s.finalPlace ?? "—"}</td>
										<td className={tdRight}>{s.points}</td>
										<td className={td}>{s.move === null ? "—" : tm(s.move)}</td>
										<td className={td}>
											<Link
												className="hover:underline"
												href={`/game/${id}/trener/${s.coachId}`}
											>
												{s.coachName || tr("unnamedCoach")}
											</Link>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</section>
			{coaches.length > 0 ? (
				<section className="w-full max-w-3xl">
					<h2 className="mb-2 text-xl font-bold">{t("coaches.title")}</h2>
					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead className="text-muted-foreground">
								<tr>
									<th className={th}>{t("coaches.coach")}</th>
									<th className={th}>{t("coaches.from")}</th>
									<th className={th}>{t("coaches.to")}</th>
									<HintTh className={th} hint={hint("spellEnd")}>
										{t("coaches.end")}
									</HintTh>
								</tr>
							</thead>
							<tbody>
								{[...coaches].reverse().map((c) => (
									<tr
										className="border-border border-t"
										key={`${c.coachId}-${c.fromSeason}-${c.toSeason}`}
									>
										<td className={td}>
											<Link
												className="hover:underline"
												href={`/game/${id}/trener/${c.coachId}`}
											>
												{c.name || tr("unnamedCoach")}
											</Link>
										</td>
										<td className={`${td} tabular-nums`}>
											{t("coaches.season", { season: c.fromSeason })}
										</td>
										<td className={`${td} tabular-nums`}>
											{c.toSeason === null
												? t("coaches.current")
												: t("coaches.season", { season: c.toSeason })}
										</td>
										<td className={td}>
											{c.endReason
												? t(`coaches.endReason.${c.endReason}`)
												: "–"}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</section>
			) : null}
		</PageShell>
	);
}
