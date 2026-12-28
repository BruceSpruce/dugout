import { TRPCError } from "@trpc/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { Panel } from "~/components/ui/panel";
import { isCupId } from "~/engine/cups";
import type { CupId } from "~/engine/world-calendar";
import { cupKeyOf, cupRoundKey } from "~/i18n/labels";
import { api } from "~/trpc/server";
import { CupMatches } from "../_components/cup-round";
import { DrawChoice } from "../_components/draw-choice";
import { CupDrawButton } from "./_components/cup-draw-button";
import { CupScorers } from "./_components/cup-scorers";
import { CupTabs } from "./_components/cup-tabs";

export const dynamic = "force-dynamic";

const MAX_INT = 2147483647;

type CupScreenData = Awaited<ReturnType<typeof api.game.cup>>;

/** The `?cup=` parameter: a cup id, else undefined (the server picks the cup). */
function cupParam(raw: string | string[] | undefined): CupId | undefined {
	const value = Array.isArray(raw) ? raw[0] : raw;
	const id = Number(value);
	return isCupId(id) ? id : undefined;
}

/** One cup's tab: the user's matches, the rounds, the scorers and the winners. */
async function CupSections({
	gameId,
	screen,
}: {
	gameId: number;
	screen: CupScreenData;
}) {
	const t = await getTranslations("cup");
	const tr = await getTranslations("round.cup");
	const { cup } = screen;
	const userClubId = screen.userClubId ?? -1;
	const rounds = [...screen.rounds].reverse();
	const ownRounds = [...new Set(screen.ownMatches.map((m) => m.round))];

	return (
		<>
			<section className="w-full">
				<h2 className="mb-2 text-xl font-bold">{t("own")}</h2>
				{ownRounds.length === 0 ? (
					<p className="text-muted-foreground">{t("noOwn")}</p>
				) : (
					<div className="flex flex-col gap-3">
						{ownRounds.map((round) => (
							<CupMatches
								gameId={gameId}
								key={round}
								matches={screen.ownMatches.filter((m) => m.round === round)}
								title={tr(cupRoundKey(cup, round))}
								userClubId={userClubId}
							/>
						))}
					</div>
				)}
			</section>

			<section className="w-full">
				<h2 className="mb-2 text-xl font-bold">{t("rounds")}</h2>
				{rounds.length === 0 ? (
					<p className="text-muted-foreground">{t("noRounds")}</p>
				) : (
					<div className="flex flex-col gap-3">
						{rounds.map((r) =>
							r.drawPending ? (
								<Panel className="w-full max-w-3xl text-sm" key={r.round}>
									<h3 className="text-muted-foreground mb-1">
										{tr(cupRoundKey(cup, r.round))}
									</h3>
									<DrawChoice
										cup={cup}
										gameId={gameId}
										matches={r.matches}
										round={r.round}
										userClubId={userClubId}
									/>
								</Panel>
							) : (
								<div className="flex flex-col items-start gap-1" key={r.round}>
									<CupMatches
										gameId={gameId}
										matches={r.matches}
										title={tr(cupRoundKey(cup, r.round))}
										userClubId={userClubId}
									/>
									<CupDrawButton
										cup={cup}
										matches={r.matches}
										round={r.round}
										userClubId={userClubId}
									/>
								</div>
							),
						)}
					</div>
				)}
			</section>

			<section className="w-full">
				<h2 className="mb-2 text-xl font-bold">{t("scorers")}</h2>
				<Panel>
					<CupScorers
						gameId={gameId}
						rows={screen.scorers}
						userClubId={userClubId}
					/>
				</Panel>
			</section>

			<section className="w-full">
				<h2 className="mb-2 text-xl font-bold">{t("winners")}</h2>
				{screen.winners.length === 0 ? (
					<p className="text-muted-foreground">{t("noWinners")}</p>
				) : (
					<Panel>
						<ul className="flex flex-col text-sm">
							{screen.winners.map((w) => {
								const status = [
									w.final.extraTime ? t("aet") : null,
									w.final.penalties ? t("pens", w.final.penalties) : null,
								]
									.filter((x) => x !== null)
									.join(", ");
								return (
									<li
										className={`border-border flex flex-wrap items-baseline gap-x-3 border-t px-1.5 py-1 first:border-t-0 ${w.clubId === userClubId ? "bg-highlight" : ""}`}
										key={w.seasonNo}
									>
										<span className="text-muted-foreground">
											{t("season", { season: w.seasonNo })}
										</span>
										<Link
											className="font-bold hover:underline"
											href={`/game/${gameId}/klub/${w.clubId}`}
										>
											{w.clubName}
										</Link>
										<span className="text-muted-foreground tabular-nums">
											{w.final.home} {w.final.homeGoals}:{w.final.awayGoals}{" "}
											{w.final.away}
											{status ? ` (${status})` : ""}
										</span>
									</li>
								);
							})}
						</ul>
					</Panel>
				)}
			</section>
		</>
	);
}

export default async function CupPage({
	params,
	searchParams,
}: {
	params: Promise<{ id: string }>;
	searchParams: Promise<{ cup?: string | string[] }>;
}) {
	const { id } = await params;
	if (!/^[1-9]\d*$/.test(id)) notFound();
	const gameId = Number(id);
	// Postgres integer range, as in the router's zod schema: larger ids are a 404, not a 500.
	if (gameId > MAX_INT) notFound();

	// The AI finished an abandoned match: the round screen shows the notice.
	const { settled } = await api.match.settle({ gameId });
	if (settled) redirect(`/game/${gameId}`);

	// The chosen cup (`?cup=`, else the server's: the user's country's with the nearest round), then
	// the other cups of the career, so switching a tab needs no server round trip.
	let first: CupScreenData;
	try {
		first = await api.game.cup({
			gameId,
			cup: cupParam((await searchParams).cup),
		});
	} catch (e) {
		if (e instanceof TRPCError && e.code === "NOT_FOUND") notFound();
		throw e;
	}
	const shown = first.countries.flatMap((group) => {
		const cups = group.cups
			.filter((c) => c.available || c.cup === first.cup)
			.map((c) => c.cup);
		const [start] = cups;
		if (start === undefined) return [];
		const cup = cups.includes(group.cup) ? group.cup : start;
		return [{ country: group.country, cup, cups }];
	});
	const loaded = await Promise.all(
		shown.map(async (group) => ({
			...group,
			screens: await Promise.all(
				group.cups.map((cup) =>
					cup === first.cup ? first : api.game.cup({ gameId, cup }),
				),
			),
		})),
	);
	const t = await getTranslations("cup");
	const tc = await getTranslations("common");
	const tl = await getTranslations("career.league");

	const groups = loaded.map(({ country, cup, screens }) => ({
		country,
		cup: String(cup),
		tabs: screens.map((screen) => ({
			id: String(screen.cup),
			label: tl(cupKeyOf(screen.cup)),
			content: <CupSections gameId={gameId} screen={screen} />,
		})),
	}));

	return (
		<PageShell className="flex min-h-screen flex-col items-center gap-8 px-4 py-10">
			<div className="w-full max-w-3xl">
				<BackLink href={`/game/${id}`}>{tc("backToRound")}</BackLink>
				<h1 className="mt-2 text-3xl font-extrabold">{t("title")}</h1>
				<p className="text-muted-foreground text-sm">
					{t("season", { season: first.seasonNo })}
				</p>
			</div>

			<CupTabs groups={groups} initial={String(first.cup)} />
		</PageShell>
	);
}
