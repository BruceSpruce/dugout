"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Fragment, useMemo, useState } from "react";

import { Button } from "~/components/ui/button";
import { Pagination } from "~/components/ui/pagination";
import { PotentialStars } from "~/components/ui/potential-stars";
import { SortHeader } from "~/components/ui/sort-header";
import { useTable } from "~/components/ui/use-table";
import type { Position } from "~/engine/attributes";
import { type CareerCountry, MARKET_COUNTRIES } from "~/engine/career-leagues";
import { TRANSFER_TIERS } from "~/server/game/transfer-tiers";
import type { TransferMarketView } from "~/server/game/user-transfers";
import { useCountryName } from "../../_components/country-name";
import { PlayerFlag } from "../../_components/player-flag";
import { deltaClass, deltaFormat } from "../../_components/points-format";
import { POSITION_RANK } from "../../_components/position-rank";
import { useSeveralCountries, useTierName } from "../../_components/tier-name";
import {
	filterMarket,
	gainOver,
	type MarketFilter,
	marketAccessors,
	NO_FILTER,
} from "./market-view";
import {
	ClubCell,
	Confirm,
	PlayerLink,
	type Trade,
	usePoints,
} from "./trade-parts";

const COLUMNS = [
	"player",
	"position",
	"age",
	"overall",
	"gain",
	"potential",
	"club",
	"price",
] as const;

const RIGHT: ReadonlySet<string> = new Set([
	"age",
	"overall",
	"gain",
	"potential",
	"price",
]);

const POSITIONS = (Object.keys(POSITION_RANK) as Position[]).sort(
	(a, b) => POSITION_RANK[a] - POSITION_RANK[b],
);

const selectClass =
	"bg-surface text-foreground ring-border rounded px-2 py-1 ring-1";

const oneDecimal = { minimumFractionDigits: 1, maximumFractionDigits: 1 };

/** Players the AI clubs sell, filtered, sorted and paged here. */
export function BuyTab({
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
	const tr = useTranslations("ranking");
	const tierName = useTierName();
	const several = useSeveralCountries();
	const countryName = useCountryName();
	const tc = useTranslations("common.potential");
	const hint = useTranslations("columnHint");
	const format = useFormatter();
	const points = usePoints();
	const [filter, setFilter] = useState<MarketFilter>(NO_FILTER);
	const [chosen, setChosen] = useState<number | null>(null);

	const { balance, spendable, weakestStarters } = view;
	const rows = useMemo(
		() => filterMarket(view.market, filter, spendable),
		[view.market, filter, spendable],
	);
	const accessors = useMemo(
		() => marketAccessors(weakestStarters),
		[weakestStarters],
	);
	const table = useTable(rows, { accessors, pageSize: 10 });

	const change = (next: Partial<MarketFilter>) => {
		setFilter((f) => ({ ...f, ...next }));
		setChosen(null);
		table.setPage(0);
	};
	const left = view.trades?.purchases.left ?? 0;
	const blocked = view.block !== null || left === 0;
	const weakest =
		filter.position === null ? undefined : weakestStarters[filter.position];

	if (left === 0) {
		return <p className="text-muted-foreground">{t("market.noPurchases")}</p>;
	}

	return (
		<div className="flex flex-col gap-3">
			<div className="flex flex-wrap items-end gap-4 text-sm">
				<label className="text-muted-foreground flex flex-col gap-1">
					{t("col.position")}
					<select
						className={selectClass}
						onChange={(e) =>
							change({
								position: (e.target.value || null) as Position | null,
							})
						}
						value={filter.position ?? ""}
					>
						<option value="">{t("market.allPositions")}</option>
						{POSITIONS.map((p) => (
							<option key={p} value={p}>
								{tl(`positionGroup.${p}`)}
							</option>
						))}
					</select>
				</label>
				{several ? (
					<label className="text-muted-foreground flex flex-col gap-1">
						{t("market.country")}
						<select
							className={selectClass}
							onChange={(e) =>
								change({
									country: (e.target.value || null) as CareerCountry | null,
								})
							}
							value={filter.country ?? ""}
						>
							<option value="">{t("market.allCountries")}</option>
							{MARKET_COUNTRIES.map((c) => (
								<option key={c} value={c}>
									{countryName(c)}
								</option>
							))}
						</select>
					</label>
				) : null}
				<label className="text-muted-foreground flex flex-col gap-1">
					{several ? tr("col.tier") : t("market.league")}
					<select
						className={selectClass}
						onChange={(e) =>
							change({
								tier: e.target.value === "" ? null : Number(e.target.value),
							})
						}
						value={filter.tier ?? ""}
					>
						<option value="">{t("allLeagues")}</option>
						{TRANSFER_TIERS.map((n) => (
							<option key={n} value={n}>
								{tierName(n)}
							</option>
						))}
					</select>
				</label>
				<label className="flex items-center gap-1.5 py-1">
					<input
						checked={filter.affordable}
						onChange={(e) => change({ affordable: e.target.checked })}
						type="checkbox"
					/>
					{t("market.affordable")}
				</label>
			</div>
			<p className="text-sm">
				{t("market.budget", {
					points: points(spendable),
					reserve: points(view.reserve),
				})}
			</p>
			{weakest !== undefined ? (
				<p className="text-sm">
					{t("market.weakest", {
						overall: format.number(weakest, oneDecimal),
					})}
				</p>
			) : null}
			{rows.length === 0 ? (
				<p className="text-muted-foreground">{t("market.noPlayers")}</p>
			) : (
				<>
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
													: c === "gain" || c === "overall" || c === "price"
														? hint(c)
														: undefined
											}
											key={c}
											onSort={table.onSort}
											sort={table.sort}
											sortKey={c}
										>
											{c === "gain"
												? t("market.gain")
												: c === "potential"
													? tc("title")
													: c === "club"
														? t("market.club")
														: t(`col.${c}`)}
										</SortHeader>
									))}
									<th className="px-1.5 py-1">
										<span className="sr-only">{t("market.buy")}</span>
									</th>
								</tr>
							</thead>
							<tbody>
								{table.rows.map((r) => {
									const gain = gainOver(r, weakestStarters);
									const tooExpensive = r.price > spendable;
									return (
										<Fragment key={r.playerId}>
											<tr className="border-border border-t">
												<td className="px-1.5 py-1">
													<PlayerFlag nationality={r.nationality} />
													<PlayerLink
														gameId={gameId}
														name={r.name}
														playerId={r.playerId}
													/>
													{r.wantsAway ? (
														<span className="text-muted-foreground block text-xs">
															{t("market.wantsAway")}
														</span>
													) : null}
												</td>
												<td className="px-1.5 py-1">
													{tl(`position.${r.position}`)}
												</td>
												<td className="px-1.5 py-1 text-right tabular-nums">
													{r.age ?? "—"}
												</td>
												<td className="px-1.5 py-1 text-right tabular-nums">
													{format.number(r.overall, oneDecimal)}
												</td>
												<td
													className={`px-1.5 py-1 text-right tabular-nums ${gain === null ? "" : deltaClass(gain)}`}
												>
													{gain === null
														? "—"
														: format.number(gain, deltaFormat(gain))}
												</td>
												<td className="px-1.5 py-1 text-right">
													<PotentialStars empty="—" stars={r.potentialStars} />
												</td>
												<td className="px-1.5 py-1">
													<ClubCell
														clubId={r.clubId}
														country={r.country}
														gameId={gameId}
														name={r.clubName}
														tier={r.tier}
													/>
												</td>
												<td className="px-1.5 py-1 text-right tabular-nums">
													{points(r.price)}
												</td>
												<td className="px-1.5 py-1 text-right">
													<Button
														disabled={blocked || tooExpensive || trade.pending}
														onClick={() => {
															trade.reset();
															setChosen(r.playerId);
														}}
														size="sm"
														title={
															tooExpensive
																? t("market.tooExpensive")
																: undefined
														}
														variant="secondary"
													>
														{t("market.buy")}
													</Button>
												</td>
											</tr>
											{chosen === r.playerId && !blocked && !tooExpensive ? (
												<tr>
													<td className="pb-1" colSpan={COLUMNS.length + 1}>
														<Confirm
															balance={balance}
															onCancel={() => setChosen(null)}
															onConfirm={() => {
																setChosen(null);
																trade.buy(r.playerId, r.price);
															}}
															pending={trade.pending}
															price={r.price}
															question={t("market.buyQuestion", {
																player: r.name,
																points: points(r.price),
															})}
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
				</>
			)}
		</div>
	);
}
