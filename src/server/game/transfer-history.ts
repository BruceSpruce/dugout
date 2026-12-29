// The transfers of a career for the views (FR-032): the ledger dugout_game_transfer with names, for
// the transfers screen and the club and player dashboards. Pure grouping and filtering, then one
// query.

import { sql } from "drizzle-orm";

import type { Position } from "~/engine/attributes";
import type { CareerCountry } from "~/engine/career-leagues";
import type { CoachWindow } from "~/engine/coach-market";
import type { Db } from "~/import/api-football/load";
import { loadLeagueClubs } from "./coach-market";
import { TRANSFER_TIERS } from "./transfer-tiers";

export { TRANSFER_TIERS };

export type TransferRow = {
	seasonNo: number;
	window: CoachWindow;
	/** Order of the move within its window. */
	seq: number;
	playerId: number;
	playerName: string;
	position: Position;
	/** Age and overall as they were in the window; age null = birth date unknown. */
	age: number | null;
	overall: number;
	fromClubId: number;
	fromClubName: string;
	fromTier: number;
	/** The country of the club's league; null = unknown. */
	fromCountry: CareerCountry | null;
	toClubId: number;
	toClubName: string;
	toTier: number;
	toCountry: CareerCountry | null;
	/** Coach points the buyer paid and the seller got. */
	price: number;
	income: number;
};

export type TransferWindowView = {
	seasonNo: number;
	window: CoachWindow;
	/** Highest price first. */
	rows: TransferRow[];
};

export const windowKey = (w: {
	seasonNo: number;
	window: CoachWindow;
}): string => `${w.seasonNo}-${w.window}`;

/** Newest window first (winter is after summer), within a window the highest price first. */
export function sortTransfers(rows: readonly TransferRow[]): TransferRow[] {
	const order = (w: CoachWindow) => (w === "winter" ? 1 : 0);
	return [...rows].sort(
		(a, b) =>
			b.seasonNo - a.seasonNo ||
			order(b.window) - order(a.window) ||
			b.price - a.price ||
			a.seq - b.seq,
	);
}

/** The windows with at least one move, newest first. */
export function groupTransferWindows(
	rows: readonly TransferRow[],
): TransferWindowView[] {
	const byKey = new Map<string, TransferWindowView>();
	for (const row of sortTransfers(rows)) {
		const key = windowKey(row);
		const view = byKey.get(key) ?? {
			seasonNo: row.seasonNo,
			window: row.window,
			rows: [],
		};
		view.rows.push(row);
		byKey.set(key, view);
	}
	return [...byKey.values()];
}

/** The window of `?okno=<season>-<summer|winter>`; anything else is the latest. Null without windows. */
export function pickWindow(
	windows: readonly TransferWindowView[],
	param: string | string[] | undefined,
): TransferWindowView | null {
	return windows.find((w) => windowKey(w) === param) ?? windows[0] ?? null;
}

/** The tier of `?liga=<1..5>`; anything else is null = all leagues. */
export function pickTier(param: string | string[] | undefined): number | null {
	return TRANSFER_TIERS.find((t) => String(t) === param) ?? null;
}

/** Moves from or to a club of the tier (null = all): a move counts for the leagues of both clubs. */
export function transfersOfTier(
	rows: readonly TransferRow[],
	tier: number | null,
): TransferRow[] {
	return rows.filter(
		(r) => tier === null || r.fromTier === tier || r.toTier === tier,
	);
}

/** A club's moves of the given rows, split by direction. */
export function clubTransfers(
	rows: readonly TransferRow[],
	clubId: number,
): { arrivals: TransferRow[]; departures: TransferRow[] } {
	return {
		arrivals: rows.filter((r) => r.toClubId === clubId),
		departures: rows.filter((r) => r.fromClubId === clubId),
	};
}

/**
 * The game's transfers, all or of one club (with a season) or player, newest first. One query, and
 * with any move one more for the countries of the clubs.
 */
export async function loadTransfers(
	db: Db,
	gameId: number,
	filter: { seasonNo?: number; clubId?: number; playerId?: number } = {},
): Promise<TransferRow[]> {
	const { seasonNo, clubId, playerId } = filter;
	const rows = await db.execute<{
		season_no: number;
		window: CoachWindow;
		seq: number;
		player_id: number;
		player_name: string;
		position: Position;
		age: number | null;
		overall: number;
		from_club_id: number;
		from_club_name: string;
		seller_tier: number;
		to_club_id: number;
		to_club_name: string;
		buyer_tier: number;
		price: number;
		income: number;
	}>(
		sql`select t.season_no, t.window, t.seq, t.player_id, p.name as player_name, a.position,
				t.age, t.overall, t.from_club_id, fc.name as from_club_name, t.seller_tier,
				t.to_club_id, tc.name as to_club_name, t.buyer_tier, t.price, t.income
			from dugout_game_transfer t
			join dugout_player p on p.id = t.player_id
			join dugout_game_player_attributes a
				on a.game_id = t.game_id and a.player_id = t.player_id
			join dugout_club fc on fc.id = t.from_club_id
			join dugout_club tc on tc.id = t.to_club_id
			where t.game_id = ${gameId}
				${seasonNo === undefined ? sql`` : sql`and t.season_no = ${seasonNo}`}
				${clubId === undefined ? sql`` : sql`and (t.from_club_id = ${clubId} or t.to_club_id = ${clubId})`}
				${playerId === undefined ? sql`` : sql`and t.player_id = ${playerId}`}`,
	);
	// The country of a club never changes: the leagues of season 1 give it for every season.
	const clubs = rows.length === 0 ? null : await loadLeagueClubs(db, gameId, 1);
	const countryOf = (clubId: number) => clubs?.get(clubId)?.country ?? null;
	return sortTransfers(
		rows.map((r) => ({
			seasonNo: r.season_no,
			window: r.window,
			seq: r.seq,
			playerId: r.player_id,
			playerName: r.player_name,
			position: r.position,
			age: r.age,
			overall: Number(r.overall),
			fromClubId: r.from_club_id,
			fromClubName: r.from_club_name,
			fromTier: r.seller_tier,
			fromCountry: countryOf(r.from_club_id),
			toClubId: r.to_club_id,
			toClubName: r.to_club_name,
			toTier: r.buyer_tier,
			toCountry: countryOf(r.to_club_id),
			price: Number(r.price),
			income: Number(r.income),
		})),
	);
}
