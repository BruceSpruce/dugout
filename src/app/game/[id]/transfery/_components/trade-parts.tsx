"use client";

// Shared pieces of the trading tabs: the three mutations, the inline confirmation and the list of
// clubs that buy a player.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { Button } from "~/components/ui/button";
import { Pagination } from "~/components/ui/pagination";
import { useTable } from "~/components/ui/use-table";
import type { CareerCountry } from "~/engine/career-leagues";
import { errorText } from "~/i18n/error-text";
import type {
	MarketBuyer,
	TransferMarketView,
} from "~/server/game/user-transfers";
import { api } from "~/trpc/react";
import { ClubCountry } from "../../_components/country-name";
import { amountFormat } from "../../_components/points-format";
import { useTierName } from "../../_components/tier-name";
import { balanceAfter } from "./market-view";

/**
 * The user's trades at the position the screen was read at. Every answer, also a refusal (changed
 * terms, a moved round), reads the screen again.
 */
export function useTrade(gameId: number, view: TransferMarketView) {
	const te = useTranslations();
	const router = useRouter();
	const utils = api.useUtils();
	const [refreshing, startRefresh] = useTransition();
	const onSettled = () => {
		// The squad and the window changed: drop what other screens have cached.
		void utils.game.roundScreen.reset();
		void utils.game.aiLineup.invalidate();
		void utils.game.inboxUnread.invalidate();
		startRefresh(() => router.refresh());
	};
	const buy = api.game.buyPlayer.useMutation({ onSettled });
	const sell = api.game.sellPlayer.useMutation({ onSettled });
	const keep = api.game.keepPlayer.useMutation({ onSettled });
	const all = [buy, sell, keep];
	const failed = all.find((m) => m.error);
	const at = { gameId, seasonNo: view.seasonNo, round: view.round };
	const reset = () => {
		for (const m of all) m.reset();
	};

	return {
		pending: refreshing || all.some((m) => m.isPending),
		error: failed ? errorText(te, failed.error) : null,
		reset,
		buy: (playerId: number, price: number) => {
			reset();
			buy.mutate({ ...at, playerId, price });
		},
		sell: (playerId: number, clubId: number, income: number) => {
			reset();
			sell.mutate({ ...at, playerId, clubId, income });
		},
		keep: (playerId: number, cost: number) => {
			reset();
			keep.mutate({ ...at, playerId, cost });
		},
	};
}

export type Trade = ReturnType<typeof useTrade>;

/** A price, cost, income or balance in coach points. */
export function usePoints() {
	const format = useFormatter();
	return (points: number) => format.number(points, amountFormat(points));
}

/** An inline "are you sure" with what happens to the balance. */
export function Confirm({
	question,
	balance,
	price,
	pending,
	onConfirm,
	onCancel,
}: {
	question: string;
	balance: number;
	/** What is paid; negative = an income. */
	price: number;
	pending: boolean;
	onConfirm: () => void;
	onCancel: () => void;
}) {
	const t = useTranslations("transfers.market");
	const points = usePoints();
	return (
		<div className="bg-highlight text-foreground flex flex-wrap items-center justify-end gap-2 rounded p-2 text-sm">
			<p role="status">
				<span className="font-semibold">{question}</span>{" "}
				{t("balanceAfter", { points: points(balanceAfter(balance, price)) })}
			</p>
			<Button disabled={pending} onClick={onConfirm} size="sm">
				{t("confirm")}
			</Button>
			<Button disabled={pending} onClick={onCancel} size="sm" variant="ghost">
				{t("cancel")}
			</Button>
		</div>
	);
}

/** Name of a club, its tier and, in a career of several countries, its country. */
export function ClubCell({
	gameId,
	clubId,
	name,
	tier,
	country,
}: {
	gameId: number;
	clubId: number;
	name: string;
	tier: number;
	country: CareerCountry | null;
}) {
	const tierName = useTierName();
	return (
		<>
			<Link className="hover:underline" href={`/game/${gameId}/klub/${clubId}`}>
				{name}
			</Link>
			<span className="text-muted-foreground block text-xs">
				{tierName(tier)}
			</span>
			<ClubCountry country={country} />
		</>
	);
}

export function PlayerLink({
	gameId,
	playerId,
	name,
}: {
	gameId: number;
	playerId: number;
	name: string;
}) {
	return (
		<Link
			className="font-semibold hover:underline"
			href={`/game/${gameId}/pilkarz/${playerId}`}
		>
			{name}
		</Link>
	);
}

/** The clubs come in the order of the server, by income. */
const NO_SORT = {};

/** The clubs that buy a player, each with a sale confirmed inline. */
export function BuyerList({
	gameId,
	playerId,
	playerName,
	clubs,
	balance,
	disabled,
	trade,
}: {
	gameId: number;
	playerId: number;
	playerName: string;
	clubs: MarketBuyer[];
	balance: number;
	/** No sale is possible now. */
	disabled: boolean;
	trade: Trade;
}) {
	const t = useTranslations("transfers");
	const points = usePoints();
	const [chosen, setChosen] = useState<number | null>(null);
	const table = useTable(clubs, { accessors: NO_SORT, pageSize: 10 });
	return (
		<>
			<ul className="flex flex-col gap-1">
				{table.rows.map((c) => (
					<li
						className="border-border flex flex-col gap-1 rounded border p-2"
						key={c.clubId}
					>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex flex-col">
								<ClubCell
									clubId={c.clubId}
									country={c.country}
									gameId={gameId}
									name={c.clubName}
									tier={c.tier}
								/>
							</div>
							<dl className="ml-auto flex gap-4 tabular-nums">
								<div className="text-right">
									<dt className="text-muted-foreground text-xs">
										{t("col.price")}
									</dt>
									<dd>{points(c.price)}</dd>
								</div>
								<div className="text-right">
									<dt className="text-muted-foreground text-xs">
										{t("col.income")}
									</dt>
									<dd className="font-semibold">{points(c.income)}</dd>
								</div>
							</dl>
							<Button
								disabled={disabled || trade.pending}
								onClick={() => {
									trade.reset();
									setChosen(c.clubId);
								}}
								size="sm"
								variant="secondary"
							>
								{t("market.sell")}
							</Button>
						</div>
						{chosen === c.clubId && !disabled ? (
							<Confirm
								balance={balance}
								onCancel={() => setChosen(null)}
								onConfirm={() => {
									setChosen(null);
									trade.sell(playerId, c.clubId, c.income);
								}}
								pending={trade.pending}
								price={-c.income}
								question={`${t("market.sellQuestion", {
									player: playerName,
									club: c.clubName,
									points: points(c.income),
								})} ${t("market.lineupNote")}`}
							/>
						) : null}
					</li>
				))}
			</ul>
			<Pagination
				onPage={table.setPage}
				page={table.page}
				pages={table.pages}
			/>
		</>
	);
}
