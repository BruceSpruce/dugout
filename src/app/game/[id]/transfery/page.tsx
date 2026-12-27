import { TRPCError } from "@trpc/server";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { buttonClass } from "~/components/ui/button";
import { BackLink, PageShell } from "~/components/ui/page-shell";
import { Panel } from "~/components/ui/panel";
import { errorText } from "~/i18n/error-text";
import {
	pickTier,
	pickWindow,
	TRANSFER_TIERS,
	transfersOfTier,
	windowKey,
} from "~/server/game/transfer-history";
import { api } from "~/trpc/server";
import { TierName } from "../_components/tier-name";
import { TransferMarket } from "./_components/transfer-market";
import { TransfersTable } from "./_components/transfers-table";

export const dynamic = "force-dynamic";

const MAX_INT = 2147483647;

export default async function TransfersPage({
	params,
	searchParams,
}: {
	params: Promise<{ id: string }>;
	searchParams: Promise<{
		okno?: string | string[];
		liga?: string | string[];
	}>;
}) {
	const { id } = await params;
	const { okno, liga } = await searchParams;
	if (!/^[1-9]\d*$/.test(id)) notFound();
	const gameId = Number(id);
	// Postgres integer range, as in the router's zod schema: larger ids are a 404, not a 500.
	if (gameId > MAX_INT) notFound();

	// The AI finished an abandoned match: the round screen shows the notice.
	const { settled } = await api.match.settle({ gameId });
	if (settled) redirect(`/game/${gameId}`);

	let data: Awaited<ReturnType<typeof api.game.transfers>>;
	try {
		data = await api.game.transfers({ gameId });
	} catch (e) {
		if (e instanceof TRPCError && e.code === "NOT_FOUND") notFound();
		throw e;
	}
	const market = await api.game.transferMarket({ gameId });
	const tradable =
		market.block === null || market.block === "transferRequestsPending";
	const t = await getTranslations("transfers");
	const te = await getTranslations();
	const tc = await getTranslations("common");

	const current = pickWindow(data.windows, okno);
	const tier = pickTier(liga);
	const rows = current ? transfersOfTier(current.rows, tier) : [];
	const choice = (
		key: string,
		label: ReactNode,
		selected: boolean,
		window: string,
		league: number | null,
	) => (
		<Link
			aria-current={selected ? "page" : undefined}
			className={buttonClass(selected ? "primary" : "secondary", "sm")}
			href={`/game/${id}/transfery?okno=${window}${league === null ? "" : `&liga=${league}`}`}
			key={key}
		>
			{label}
		</Link>
	);

	const past =
		current === null ? (
			<p className="text-muted-foreground w-full max-w-4xl">{t("empty")}</p>
		) : (
			<section className="flex w-full max-w-4xl flex-col gap-3">
				<nav aria-label={t("windowsLabel")} className="flex flex-wrap gap-1.5">
					{data.windows.map((w) =>
						choice(
							windowKey(w),
							t(`title.${w.window}`, { season: w.seasonNo }),
							w === current,
							windowKey(w),
							tier,
						),
					)}
				</nav>
				<nav aria-label={t("leaguesLabel")} className="flex flex-wrap gap-1.5">
					{choice(
						"all",
						t("allLeagues"),
						tier === null,
						windowKey(current),
						null,
					)}
					{TRANSFER_TIERS.map((n) =>
						choice(
							String(n),
							<TierName tier={n} />,
							tier === n,
							windowKey(current),
							n,
						),
					)}
				</nav>
				<Panel padding="lg">
					{rows.length === 0 ? (
						<p className="text-muted-foreground">{t("emptyLeague")}</p>
					) : (
						<TransfersTable
							columns={[
								"player",
								"position",
								"age",
								"overall",
								"from",
								"to",
								"price",
								"income",
							]}
							gameId={gameId}
							// A new list starts unsorted on its first page.
							key={`${windowKey(current)}-${tier}`}
							rows={rows}
						/>
					)}
				</Panel>
			</section>
		);

	return (
		<PageShell className="flex min-h-screen flex-col items-center gap-8 px-4 py-10">
			<div className="w-full max-w-4xl">
				<BackLink href={`/game/${id}`}>{tc("backToRound")}</BackLink>
				<h1 className="mt-2 text-3xl font-extrabold">{t("menu")}</h1>
				<p className="text-muted-foreground text-sm">{t("note")}</p>
			</div>
			{market.window !== null && tradable ? (
				<TransferMarket
					gameId={gameId}
					history={past}
					startWithHistory={okno !== undefined || liga !== undefined}
					view={market}
				/>
			) : (
				<>
					{/* An open window the user cannot trade in yet: say why. */}
					{market.window !== null && market.block !== null ? (
						<p className="w-full max-w-4xl font-semibold">
							{errorText(te, { code: market.block })}
						</p>
					) : null}
					{past}
				</>
			)}
		</PageShell>
	);
}
