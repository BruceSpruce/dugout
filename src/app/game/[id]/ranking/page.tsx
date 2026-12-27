import { TRPCError } from "@trpc/server";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { api } from "~/trpc/server";
import { CoachRankingTable } from "../_components/coach-ranking-table";
import { LeagueTabs } from "../_components/league-tabs";
import { TIER_KEYS, tierKeyOf } from "../_components/ranking-tiers";
import { TierName } from "../_components/tier-name";

export const dynamic = "force-dynamic";

const MAX_INT = 2147483647;

export default async function RankingPage({
	params,
	searchParams,
}: {
	params: Promise<{ id: string }>;
	searchParams: Promise<{ poziom?: string | string[] }>;
}) {
	const { id } = await params;
	if (!/^[1-9]\d*$/.test(id)) notFound();
	const gameId = Number(id);
	// Postgres integer range, as in the router's zod schema: larger ids are a 404, not a 500.
	if (gameId > MAX_INT) notFound();
	// `?poziom=1..5`; anything else means every coach.
	const { poziom } = await searchParams;
	const tier = tierKeyOf((Array.isArray(poziom) ? poziom[0] : poziom) ?? "");

	// The AI finished an abandoned match: the round screen shows the notice.
	const { settled } = await api.match.settle({ gameId });
	if (settled) redirect(`/game/${gameId}`);

	let rows: Awaited<ReturnType<typeof api.game.ranking>>;
	try {
		rows = await api.game.ranking({
			gameId,
			tier: tier ? Number(tier) : undefined,
		});
	} catch (e) {
		if (e instanceof TRPCError && e.code === "NOT_FOUND") notFound();
		throw e;
	}
	const t = await getTranslations("ranking");
	const tc = await getTranslations("common");
	const path = `/game/${id}/ranking`;
	const tabs = [
		{ href: path, label: t("allTiers"), active: tier === null },
		...TIER_KEYS.map((k) => ({
			href: `${path}?poziom=${k}`,
			label: <TierName tier={k} />,
			active: tier === k,
		})),
	];

	return (
		<PageShell className="flex min-h-screen flex-col items-center gap-8 px-4 py-10">
			<div className="w-full max-w-3xl">
				<BackLink href={`/game/${id}`}>{tc("backToRound")}</BackLink>
				<h1 className="mt-2 text-3xl font-extrabold">{t("title")}</h1>
			</div>

			<section className="w-full max-w-3xl">
				<LeagueTabs label={t("tabsLabel")} tabs={tabs} />
				{rows.length === 0 ? (
					<p className="text-foreground">{t("notYet")}</p>
				) : (
					<CoachRankingTable
						gameId={gameId}
						key={tier ?? "all"}
						paged
						rows={rows}
						seasonColumn
						tierColumn={tier === null}
					/>
				)}
			</section>
		</PageShell>
	);
}
