import { TRPCError } from "@trpc/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { HintTh } from "~/components/ui/hint";
import { NationFlag } from "~/components/ui/nation-flag";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { Panel } from "~/components/ui/panel";
import { PotentialStars } from "~/components/ui/potential-stars";
import { cupKeyOf, cupRoundKey, leagueKeyOf } from "~/i18n/labels";
import { nationalityLabel } from "~/i18n/nationality";
import { api } from "~/trpc/server";
import { AggregateScore } from "../../_components/aggregate-score";
import { ATTRIBUTE_GROUPS } from "../../_components/attribute-groups";
import { AttributeRow } from "../../_components/attribute-row";
import { ClubBadge } from "../../_components/club-badge";
import { ratingClass } from "../../_components/rating";
import { TransfersTable } from "../../transfery/_components/transfers-table";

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

export default async function PlayerDashboardPage({
	params,
	searchParams,
}: {
	params: Promise<{ id: string; playerId: string }>;
	searchParams: Promise<{ z?: string | string[] }>;
}) {
	const { id, playerId: playerParam } = await params;
	const { z } = await searchParams;
	const fromMatch = z === "mecz";
	if (!/^[1-9]\d*$/.test(id) || !/^[1-9]\d*$/.test(playerParam)) notFound();
	const gameId = Number(id);
	const playerId = Number(playerParam);
	// Postgres integer range, as in the router's zod schema: larger ids are a 404, not a 500.
	if (gameId > MAX_INT || playerId > MAX_INT) notFound();

	// The AI finished an abandoned match: the round screen shows the notice.
	const { settled } = await api.match.settle({ gameId });
	if (settled) redirect(`/game/${gameId}`);

	let data: Awaited<ReturnType<typeof api.game.player>>;
	try {
		data = await api.game.player({ gameId, playerId });
	} catch (e) {
		if (e instanceof TRPCError && e.code === "NOT_FOUND") notFound();
		throw e;
	}
	const t = await getTranslations("player");
	const hint = await getTranslations("columnHint");
	const tc = await getTranslations("common");
	const tpo = await getTranslations("common.potential");
	const tl = await getTranslations("career.league");
	const tp = await getTranslations("round.playoffs");
	const tcup = await getTranslations("round.cup");
	const tpos = await getTranslations("labels.position");
	const ta = await getTranslations("attributes");
	const tab = await getTranslations("lineup.absence");
	const tcl = await getTranslations("club.fixtures");
	const locale = await getLocale();
	const format = await getFormatter();
	const ttr = await getTranslations("transfers");
	const { header, status, attributes, season, lastMatches, seasons } = data;
	const { transfers } = data;
	// The club column only when a listed match was played for another club than today's (or his last).
	const lastClubId = header.club?.clubId ?? header.retired?.clubId;
	const movedLately = lastMatches.some((m) => m.clubId !== lastClubId);

	const num = (v: number, digits: number) =>
		format.number(v, {
			minimumFractionDigits: digits,
			maximumFractionDigits: digits,
		});
	const pct = (v: number) =>
		format.number(v / 100, { style: "percent", maximumFractionDigits: 1 });
	const int = (v: number | null) => (v === null ? "—" : format.number(v));
	const leagueName = (leagueApiId: number, fallback: string) => {
		const key = leagueKeyOf(leagueApiId);
		return key ? tl(key) : fallback;
	};
	const leagueLine = (
		league: { leagueApiId: number; tier: number; name: string } | null,
	) =>
		league
			? t("clubLine", {
					league: leagueName(league.leagueApiId, league.name),
					tier: league.tier,
				})
			: "—";
	const clubLink = (clubId: number, name: string) => (
		<Link className="hover:underline" href={`/game/${id}/klub/${clubId}`}>
			{name}
		</Link>
	);
	const tile = (label: string, value: React.ReactNode) => (
		<Panel>
			<div className="text-muted-foreground text-xs">{label}</div>
			<div className="text-xl font-bold tabular-nums">{value}</div>
		</Panel>
	);
	const empty = (text: string) => <p className="text-foreground">{text}</p>;
	const ratingBox = (tenths: number | null) =>
		tenths === null ? (
			<span
				className={`text-surface inline-block rounded-sm px-1.5 font-bold ${ratingClass(null, false)}`}
			>
				—
			</span>
		) : (
			<span
				className={`text-surface inline-block rounded-sm px-1.5 font-bold ${ratingClass(tenths / 10, false)}`}
			>
				{num(tenths / 10, 1)}
			</span>
		);

	const subregionNames = {
		"GB-ENG": t("nation.GB-ENG"),
		"GB-SCT": t("nation.GB-SCT"),
		"GB-WLS": t("nation.GB-WLS"),
		"GB-NIR": t("nation.GB-NIR"),
	};
	const nationName =
		nationalityLabel(header.nationalityCode, locale, subregionNames) ??
		header.nationality;

	const isKeeper = header.position === "Goalkeeper";
	const stats: [string, React.ReactNode][] = [
		[t("season.apps"), season.apps],
		[t("season.minutes"), format.number(season.minutes)],
		[t("season.goals"), int(season.goals)],
		[t("season.assists"), int(season.assists)],
		[t("season.yellow"), season.yellow],
		[t("season.red"), season.red],
		[
			t("season.rating"),
			season.avgRating === null ? "—" : ratingBox(season.avgRating),
		],
		[
			t("season.shots"),
			season.shots === null
				? "—"
				: t("season.shotsValue", {
						shots: format.number(season.shots),
						on: int(season.shotsOn),
					}),
		],
		[t("season.keyPasses"), int(season.keyPasses)],
		[
			t("season.passAccuracy"),
			season.passAccuracy === null ? "—" : pct(season.passAccuracy),
		],
		[t("season.tackles"), int(season.tackles)],
		...(isKeeper
			? ([
					[t("season.saves"), int(season.saves)],
					[t("season.conceded"), int(season.conceded)],
				] as [string, React.ReactNode][])
			: []),
	];

	return (
		<PageShell className="flex min-h-screen flex-col items-center gap-8 px-4 py-10">
			<div className="w-full max-w-3xl">
				{fromMatch ? (
					<BackLink href={`/game/${id}/mecz`}>{tc("backToMatch")}</BackLink>
				) : (
					<BackLink href={`/game/${id}`}>{tc("backToRound")}</BackLink>
				)}
				<div className="mt-2 flex flex-wrap items-center gap-3">
					{header.club === null ? null : header.club.crest ? (
						// biome-ignore lint/performance/noImgElement: local crest as a data URI, nothing to optimise
						<img
							alt={header.club.name}
							className="h-10 w-10 object-contain"
							height={40}
							src={header.club.crest}
							width={40}
						/>
					) : (
						<ClubBadge
							clubId={header.club.clubId}
							code={null}
							logoUrl={null}
							name={header.club.name}
							size={40}
						/>
					)}
					<div>
						<h1 className="text-3xl font-extrabold">{header.name}</h1>
						{header.fullName ? (
							<div className="text-muted-foreground">{header.fullName}</div>
						) : null}
					</div>
				</div>
				{header.retired ? (
					<>
						<p className="text-foreground mt-2 font-semibold">
							{t("retired.line", {
								season: header.retired.seasonNo,
								age: header.age ?? "—",
							})}
						</p>
						<p className="text-foreground">
							<span className="text-muted-foreground">
								{t("retired.lastClub")}{" "}
							</span>
							<span className="font-semibold">
								{clubLink(header.retired.clubId, header.retired.clubName)}
							</span>
						</p>
					</>
				) : null}
				{header.club ? (
					<p className="text-foreground mt-2 flex flex-wrap items-center gap-x-2">
						<span className="text-muted-foreground">{t("club")}</span>
						<span className="font-semibold">
							{clubLink(header.club.clubId, header.club.name)}
						</span>
						<span>{leagueLine(header.club.league)}</span>
					</p>
				) : null}
				{header.academy ? (
					<p className="text-foreground flex flex-wrap items-center gap-x-2">
						<span className="text-muted-foreground">{t("academy.label")}</span>
						<span className="font-semibold">
							{clubLink(header.academy.clubId, header.academy.clubName)}
						</span>
						<span>
							{t("academy.joined", {
								season: header.academy.seasonNo,
								age: header.academy.age,
							})}
						</span>
					</p>
				) : null}
				<p className="text-foreground">
					<span className="text-muted-foreground">{t("nationality")} </span>
					{nationName ? (
						<span>
							<NationFlag code={header.nationalityCode} /> {nationName}
						</span>
					) : (
						"—"
					)}
				</p>
			</div>

			<section
				className={`grid w-full max-w-3xl gap-3 ${header.potentialStars === null ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-4"}`}
			>
				{tile(header.retired ? t("retired.age") : t("age"), header.age ?? "—")}
				{tile(t("position"), tpos(header.position))}
				{tile(t("overall"), num(header.overall, 1))}
				{header.potentialStars === null
					? null
					: tile(
							tpo("title"),
							<PotentialStars stars={header.potentialStars} />,
						)}
			</section>

			{status ? (
				<section className="w-full max-w-3xl">
					<h2 className="mb-2 text-xl font-bold">{t("status.title")}</h2>
					<div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
						{status.unavailable
							? tile(
									t("status.absence"),
									<span className="text-danger">
										{tab(status.unavailable.kind, {
											n: status.unavailable.matches,
										})}
									</span>,
								)
							: null}
						{tile(t("status.fitness"), pct(status.fitness))}
						{tile(
							t("status.form"),
							format.number(status.form, {
								minimumFractionDigits: 2,
								maximumFractionDigits: 2,
								signDisplay: "exceptZero",
							}),
						)}
					</div>
				</section>
			) : null}

			<section className="w-full max-w-3xl">
				<h2 className="mb-2 text-xl font-bold">{t("attributes.title")}</h2>
				<div className="grid gap-4 sm:grid-cols-2">
					{ATTRIBUTE_GROUPS.map((group) => (
						<Panel key={group.id}>
							<h3 className="text-muted-foreground mb-1 text-sm font-bold">
								{ta(`group.${group.id}`)}
							</h3>
							<ul className="flex flex-col gap-1">
								{group.attributes.map((attr) => (
									<AttributeRow
										id={attr}
										key={attr}
										text={num(attributes.values[attr], 1)}
										value={attributes.values[attr]}
									/>
								))}
							</ul>
						</Panel>
					))}
				</div>
			</section>

			{header.retired === null ? (
				<section className="w-full max-w-3xl">
					<h2 className="mb-2 text-xl font-bold">
						{t("season.title", { season: header.seasonNo })}
					</h2>
					{season.apps === 0 ? (
						empty(t("season.none"))
					) : (
						<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
							{stats.map(([label, value]) => (
								<div key={label}>{tile(label, value)}</div>
							))}
						</div>
					)}
				</section>
			) : null}

			<section className="w-full max-w-3xl">
				<h2 className="mb-2 text-xl font-bold">{t("last.title")}</h2>
				{lastMatches.length === 0 ? (
					empty(t("last.none"))
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead className="text-muted-foreground">
								<tr>
									<th className={thRight}>{t("last.season")}</th>
									<th className={th}>{t("last.round")}</th>
									{movedLately ? (
										<th className={th}>{t("last.club")}</th>
									) : null}
									<th className={th}>{t("last.opponent")}</th>
									<th className={th}>{t("last.venue")}</th>
									<th className={thRight}>{t("last.score")}</th>
									<HintTh className={thRight} hint={hint("minutes")}>
										{t("last.minutes")}
									</HintTh>
									<HintTh className={thRight} hint={hint("playerGoals")}>
										{t("last.goals")}
									</HintTh>
									<HintTh className={thRight} hint={hint("assists")}>
										{t("last.assists")}
									</HintTh>
									<th className={th}>{t("last.cards")}</th>
									<HintTh className={thRight} hint={hint("matchRating")}>
										{t("last.rating")}
									</HintTh>
								</tr>
							</thead>
							<tbody>
								{lastMatches.map((m) => {
									const r = m.result;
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
									const outcome = r
										? r.goalsFor > r.goalsAgainst
											? "W"
											: r.goalsFor < r.goalsAgainst
												? "L"
												: r.pens
													? r.pens.for > r.pens.against
														? "W"
														: "L"
													: "D"
										: null;
									return (
										<tr
											className="border-border border-t"
											key={`${m.seasonNo}-${m.fixtureId}`}
										>
											<td className={tdRight}>{m.seasonNo}</td>
											<td className={td}>
												{m.stage === "playoff"
													? m.playoffStage
														? tp(`stage.${m.playoffStage}`)
														: tp("title")
													: m.stage === "cup" && m.cup !== null
														? t("last.cupRoundValue", {
																cup: tl(cupKeyOf(m.cup)),
																round: tcup(cupRoundKey(m.cup, m.round)),
															})
														: t("last.roundValue", { round: m.round })}
											</td>
											{movedLately ? (
												<td className={td}>{clubLink(m.clubId, m.clubName)}</td>
											) : null}
											<td className={td}>
												{clubLink(m.opponentClubId, m.opponentName)}
											</td>
											<td className={td}>
												{m.home ? tcl("home") : tcl("away")}
											</td>
											<td className={tdRight}>
												{r && outcome ? (
													<span
														className={`font-bold ${OUTCOME_CLASS[outcome]}`}
													>
														{tc(`table.result.${outcome}`)} {r.goalsFor}:
														{r.goalsAgainst}
														{marks.length > 0 ? ` (${marks.join(", ")})` : ""}
														{r.aggregate && (
															<AggregateScore score={r.aggregate} />
														)}
													</span>
												) : (
													"—"
												)}
											</td>
											<td className={tdRight}>{m.minutes}</td>
											<td className={tdRight}>{int(m.goals)}</td>
											<td className={tdRight}>{int(m.assists)}</td>
											<td className={td}>
												{m.yellow ? (
													<span
														aria-label={t("last.yellowCard")}
														className="bg-card-yellow mr-1 inline-block h-3 w-2 rounded-xs align-middle"
														role="img"
													/>
												) : null}
												{m.red ? (
													<span
														aria-label={t("last.redCard")}
														className="bg-card-red inline-block h-3 w-2 rounded-xs align-middle"
														role="img"
													/>
												) : null}
											</td>
											<td className={tdRight}>{ratingBox(m.rating)}</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				)}
			</section>

			<section className="w-full max-w-3xl">
				<h2 className="mb-2 text-xl font-bold">{t("history.title")}</h2>
				{seasons.length === 0 ? (
					empty(t("history.none"))
				) : (
					<div className="overflow-x-auto">
						<table className="w-full text-sm">
							<thead className="text-muted-foreground">
								<tr>
									<th className={th}>{t("history.season")}</th>
									<th className={th}>{t("history.club")}</th>
									<th className={th}>{t("history.league")}</th>
									<th className={thRight}>{t("history.age")}</th>
									<HintTh className={thRight} hint={hint("apps")}>
										{t("history.apps")}
									</HintTh>
									<HintTh className={thRight} hint={hint("minutes")}>
										{t("history.minutes")}
									</HintTh>
									<th className={thRight}>{t("history.goals")}</th>
									<th className={thRight}>{t("history.assists")}</th>
									<HintTh className={thRight} hint={hint("avgRating")}>
										{t("history.rating")}
									</HintTh>
									<HintTh className={thRight} hint={hint("overallSeason")}>
										{t("history.overall")}
									</HintTh>
								</tr>
							</thead>
							<tbody>
								{seasons.map((s) => (
									<tr className="border-border border-t" key={s.seasonNo}>
										<td className={`${td} tabular-nums`}>{s.seasonNo}</td>
										<td className={td}>{clubLink(s.clubId, s.clubName)}</td>
										<td className={td}>{leagueLine(s.league)}</td>
										<td className={tdRight}>{s.age ?? "—"}</td>
										<td className={tdRight}>{s.apps}</td>
										<td className={tdRight}>{format.number(s.minutes)}</td>
										<td className={tdRight}>{int(s.goals)}</td>
										<td className={tdRight}>{int(s.assists)}</td>
										<td className={tdRight}>
											{s.avgRating === null ? "—" : ratingBox(s.avgRating)}
										</td>
										<td className={tdRight}>
											{s.overallBefore === null || s.overallAfter === null
												? "—"
												: `${num(s.overallBefore, 1)} → ${num(s.overallAfter, 1)}`}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</section>

			{transfers.length > 0 ? (
				<section className="w-full max-w-3xl">
					<h2 className="mb-2 text-xl font-bold">{ttr("menu")}</h2>
					<TransfersTable
						columns={["season", "from", "to", "overall", "price", "income"]}
						gameId={gameId}
						rows={transfers}
					/>
				</section>
			) : null}
		</PageShell>
	);
}
