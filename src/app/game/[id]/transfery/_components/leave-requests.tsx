"use client";

// Players of the user who ask to leave, settled one at a time: the first is kept for the cost or
// sold, the rest wait for their turn.

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import type { TransferMarketView } from "~/server/game/user-transfers";
import {
	BuyerList,
	Confirm,
	PlayerLink,
	type Trade,
	usePoints,
} from "./trade-parts";

export function LeaveRequests({
	gameId,
	view,
	trade,
}: {
	gameId: number;
	view: TransferMarketView;
	trade: Trade;
}) {
	const t = useTranslations("transfers");
	const tl = useTranslations("labels");
	const format = useFormatter();
	const points = usePoints();
	/** The player whose retention is being confirmed. */
	const [keeping, setKeeping] = useState<number | null>(null);
	const [first, ...waiting] = view.requests;
	if (!first) return null;
	const { player, cost, affordable, clubs } = first;

	const about = (p: typeof player) =>
		t("requests.about", {
			position: tl(`position.${p.position}`),
			age: p.age ?? "—",
			overall: format.number(p.overall, { maximumFractionDigits: 1 }),
		});

	return (
		<div className="flex flex-col gap-3 text-sm">
			<div className="flex flex-col gap-1">
				<p className="text-base">
					<PlayerLink
						gameId={gameId}
						name={player.name}
						playerId={player.playerId}
					/>{" "}
					<span className="text-muted-foreground">{about(player)}</span>
				</p>
				<p>{t("requests.cost", { points: points(cost) })}</p>
				<p>{t("open.balance", { points: points(view.balance) })}</p>
				<p className={affordable ? "" : "text-danger font-semibold"}>
					{affordable ? t("requests.choice") : t("requests.noPoints")}
				</p>
			</div>
			<Button
				className="self-start"
				disabled={!affordable || trade.pending}
				onClick={() => {
					trade.reset();
					setKeeping(player.playerId);
				}}
				size="sm"
			>
				{t("requests.keep", { points: points(cost) })}
			</Button>
			{keeping === player.playerId && affordable ? (
				<Confirm
					balance={view.balance}
					onCancel={() => setKeeping(null)}
					onConfirm={() => {
						setKeeping(null);
						trade.keep(player.playerId, cost);
					}}
					pending={trade.pending}
					price={cost}
					question={t("requests.keepQuestion", {
						player: player.name,
						points: points(cost),
					})}
				/>
			) : null}
			<h3 className="font-semibold">{t("requests.clubs")}</h3>
			<BuyerList
				balance={view.balance}
				clubs={clubs}
				disabled={false}
				gameId={gameId}
				// The next request starts without an open confirmation.
				key={player.playerId}
				playerId={player.playerId}
				playerName={player.name}
				trade={trade}
			/>
			{waiting.length > 0 ? (
				<div className="border-border flex flex-col gap-1 border-t pt-2">
					<h3 className="font-semibold">{t("requests.waiting")}</h3>
					<ul className="flex flex-col gap-0.5">
						{waiting.map((r) => (
							<li key={r.player.playerId}>
								<PlayerLink
									gameId={gameId}
									name={r.player.name}
									playerId={r.player.playerId}
								/>{" "}
								<span className="text-muted-foreground">{about(r.player)}</span>
							</li>
						))}
					</ul>
				</div>
			) : null}
		</div>
	);
}
