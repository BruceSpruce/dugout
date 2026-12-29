"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Fragment, useState } from "react";

import { Button } from "~/components/ui/button";
import { Pagination } from "~/components/ui/pagination";
import { PotentialStars } from "~/components/ui/potential-stars";
import { SortHeader } from "~/components/ui/sort-header";
import { useTable } from "~/components/ui/use-table";
import type { TransferMarketView } from "~/server/game/user-transfers";
import { PlayerFlag } from "../../_components/player-flag";
import { SQUAD_ACCESSORS } from "./market-view";
import { BuyerList, PlayerLink, type Trade } from "./trade-parts";

const COLUMNS = [
	"player",
	"position",
	"age",
	"overall",
	"potential",
	"clubs",
] as const;

const RIGHT: ReadonlySet<string> = new Set([
	"age",
	"overall",
	"potential",
	"clubs",
]);

const oneDecimal = { minimumFractionDigits: 1, maximumFractionDigits: 1 };

/** The user's squad with the number of interested clubs; the clubs of a player open below him. */
export function SellTab({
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
	const tc = useTranslations("common.potential");
	const hint = useTranslations("columnHint");
	const format = useFormatter();
	const [open, setOpen] = useState<number | null>(null);
	const table = useTable(view.squad, {
		accessors: SQUAD_ACCESSORS,
		pageSize: 10,
	});
	const left = view.trades?.sales.left ?? 0;
	const blocked = view.block !== null || left === 0;

	return (
		<div className="flex flex-col gap-3">
			{left === 0 ? (
				<p className="text-muted-foreground text-sm">{t("market.noSales")}</p>
			) : null}
			<div className="relative overflow-x-auto">
				<table className="w-full text-sm">
					<thead className="text-muted-foreground">
						<tr>
							{COLUMNS.map((c) => (
								<SortHeader
									align={RIGHT.has(c) ? "right" : "left"}
									className={`px-1.5 py-1 ${RIGHT.has(c) ? "text-right" : "text-left"}`}
									hint={
										c === "potential"
											? tc("hint")
											: c === "clubs"
												? hint("interested")
												: c === "overall"
													? hint("overall")
													: undefined
									}
									key={c}
									onSort={table.onSort}
									sort={table.sort}
									sortKey={c}
								>
									{c === "potential"
										? tc("title")
										: c === "clubs"
											? t("market.interested")
											: t(`col.${c}`)}
								</SortHeader>
							))}
							<th className="px-1.5 py-1">
								<span className="sr-only">{t("market.offers")}</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{table.rows.map((p) => {
							const expanded = open === p.playerId && p.clubs.length > 0;
							return (
								<Fragment key={p.playerId}>
									<tr className="border-border border-t">
										<td className="px-1.5 py-1">
											<PlayerFlag nationality={p.nationality} />
											<PlayerLink
												gameId={gameId}
												name={p.name}
												playerId={p.playerId}
											/>
											{p.starter ? (
												<span className="text-muted-foreground block text-xs">
													{t("market.starter")}
												</span>
											) : null}
										</td>
										<td className="px-1.5 py-1">
											{tl(`position.${p.position}`)}
										</td>
										<td className="px-1.5 py-1 text-right tabular-nums">
											{p.age ?? "—"}
										</td>
										<td className="px-1.5 py-1 text-right tabular-nums">
											{format.number(p.overall, oneDecimal)}
										</td>
										<td className="px-1.5 py-1 text-right">
											<PotentialStars empty="—" stars={p.potentialStars} />
										</td>
										<td className="px-1.5 py-1 text-right tabular-nums">
											{p.clubs.length}
										</td>
										<td className="px-1.5 py-1 text-right">
											{p.clubs.length > 0 ? (
												<Button
													aria-expanded={expanded}
													onClick={() => {
														trade.reset();
														setOpen(expanded ? null : p.playerId);
													}}
													size="sm"
													variant="secondary"
												>
													{expanded ? t("market.hide") : t("market.offers")}
												</Button>
											) : null}
										</td>
									</tr>
									{expanded ? (
										<tr>
											<td className="pb-2" colSpan={COLUMNS.length + 1}>
												<BuyerList
													balance={view.balance}
													clubs={p.clubs}
													disabled={blocked}
													gameId={gameId}
													playerId={p.playerId}
													playerName={p.name}
													trade={trade}
												/>
											</td>
										</tr>
									) : null}
								</Fragment>
							);
						})}
					</tbody>
				</table>
			</div>
			<Pagination
				onPage={table.setPage}
				page={table.page}
				pages={table.pages}
			/>
		</div>
	);
}
