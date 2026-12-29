// Pure helpers of the transfer market tabs: filters, the comparison with the user's starters, the
// balance after a trade and the sort keys. Plain module (no "use client").

import type { Position } from "~/engine/attributes";
import type { CareerCountry } from "~/engine/career-leagues";
import type { TransferMarketView } from "~/server/game/user-transfers";
import { POSITION_RANK } from "../../_components/position-rank";

export type MarketRow = TransferMarketView["market"][number];
export type SquadRow = TransferMarketView["squad"][number];

export type MarketFilter = {
	position: Position | null;
	tier: number | null;
	/** Set only in a career of several countries. */
	country: CareerCountry | null;
	affordable: boolean;
};

export const NO_FILTER: MarketFilter = {
	position: null,
	tier: null,
	country: null,
	affordable: false,
};

export function filterMarket(
	rows: readonly MarketRow[],
	{ position, tier, country, affordable }: MarketFilter,
	balance: number,
): MarketRow[] {
	return rows.filter(
		(r) =>
			(position === null || r.position === position) &&
			(tier === null || r.tier === tier) &&
			(country === null || r.country === country) &&
			(!affordable || r.price <= balance),
	);
}

/** Overall over the weakest own starter of the player's position; null without one. */
export function gainOver(
	player: { position: Position; overall: number },
	weakest: TransferMarketView["weakestStarters"],
): number | null {
	const own = weakest[player.position];
	return own === undefined ? null : player.overall - own;
}

/** The balance after paying `price` (negative price = income); never "-0". */
export const balanceAfter = (balance: number, price: number): number =>
	Math.max(0, balance - price) + 0;

const player = {
	player: (r: { name: string }) => r.name,
	position: (r: { position: Position }) => POSITION_RANK[r.position],
	age: (r: { age: number | null }) => r.age,
	overall: (r: { overall: number }) => r.overall,
	potential: (r: { potentialStars: number | null }) => r.potentialStars,
};

export const marketAccessors = (
	weakest: TransferMarketView["weakestStarters"],
) => ({
	...player,
	gain: (r: MarketRow) => gainOver(r, weakest),
	club: (r: MarketRow) => r.clubName,
	price: (r: MarketRow) => r.price,
});

export const SQUAD_ACCESSORS = {
	...player,
	clubs: (r: SquadRow) => r.clubs.length,
};
