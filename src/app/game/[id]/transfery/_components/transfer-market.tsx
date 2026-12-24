"use client";

// The transfers screen in an open window: requests to leave (only when there are any), buying,
// selling and the history the server renders.

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Panel } from "~/components/ui/panel";
import { type TabItem, Tabs } from "~/components/ui/tabs";
import type { TransferMarketView } from "~/server/game/user-transfers";
import { BuyTab } from "./buy-tab";
import { LeaveRequests } from "./leave-requests";
import { SellTab } from "./sell-tab";
import { usePoints, useTrade } from "./trade-parts";

export function TransferMarket({
	gameId,
	view,
	history,
	startWithHistory,
}: {
	gameId: number;
	/** A view of an open window the user can trade in (or has requests to settle in). */
	view: TransferMarketView;
	history: ReactNode;
	/** The address names a window or a league of the history. */
	startWithHistory: boolean;
}) {
	const t = useTranslations("transfers");
	const points = usePoints();
	const trade = useTrade(gameId, view);
	const panel = (children: ReactNode) => <Panel padding="lg">{children}</Panel>;
	const requests: TabItem[] =
		view.requests.length > 0
			? [
					{
						id: "requests",
						label: `${t("tabs.requests")} (${view.requests.length})`,
						content: panel(
							<LeaveRequests gameId={gameId} trade={trade} view={view} />,
						),
					},
				]
			: [];
	const tabs: TabItem[] = [
		...requests,
		{
			id: "buy",
			label: t("tabs.buy"),
			content: panel(<BuyTab gameId={gameId} trade={trade} view={view} />),
		},
		{
			id: "sell",
			label: t("tabs.sell"),
			content: panel(<SellTab gameId={gameId} trade={trade} view={view} />),
		},
		{ id: "history", label: t("tabs.history"), content: history },
	];
	const { trades } = view;

	return (
		<section className="flex w-full max-w-4xl flex-col gap-3">
			<div className="border-primary bg-highlight text-foreground rounded-lg border-2 p-3 text-sm">
				<p className="font-bold">
					{view.window === null
						? null
						: `${t("open.title")} · ${t(`title.${view.window}`, { season: view.seasonNo })}`}
				</p>
				<p>{t("open.balance", { points: points(view.balance) })}</p>
				{trades ? (
					<p>
						{t("open.left", {
							purchases: trades.purchases.left,
							purchasesMax: trades.purchases.max,
							sales: trades.sales.left,
							salesMax: trades.sales.max,
						})}
					</p>
				) : null}
				<p>{t("open.closes")}</p>
				{view.block === "transferRequestsPending" ? (
					<p className="font-semibold">{t("requests.first")}</p>
				) : null}
			</div>
			<div role="alert">
				{trade.error ? (
					<p className="text-danger text-sm">{trade.error}</p>
				) : null}
			</div>
			<Tabs
				defaultValue={startWithHistory ? "history" : undefined}
				tabs={tabs}
			/>
		</section>
	);
}
