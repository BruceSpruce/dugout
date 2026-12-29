// The user's transfers (FR-032, rules in ~/engine/transfers.ts): while the transfer window is open
// (dugout_game.transfer_window_position = the game's position, set by runTransferWindow) he buys
// from and sells to the AI clubs of every country by their own rules, and settles the requests of
// his players to leave (dugout_game_leave_request, stored when the window opened), one at a time
// and before anything else: he pays to keep the player or sells him. A request whose turn has come
// and which no club can buy any more is void at once for every read and decision (requestQueue);
// reads never write, so the next trade or start stores it as `lapsed` (settleBeforeStart). The
// facts, the decisions and the view rows are pure (tested without a database).

import { inArray, sql } from "drizzle-orm";

import type { PlayerAttributes, Position } from "~/engine/attributes";
import type { CareerCountry } from "~/engine/career-leagues";
import type { CoachWindow } from "~/engine/coach-market";
import {
	buyersFor,
	canJoin,
	canLeave,
	isStarter,
	marketFor,
	type PlannedTransfer,
	purchaseReserve,
	spendableOf,
	TRANSFERS,
	type TransferClub,
	type TransferInput,
	type WindowProgress,
	type WindowTime,
	weakestStarters,
} from "~/engine/transfers";
import { isSummerPosition } from "~/engine/world-calendar";
import type { Db } from "~/import/api-football/load";
import { AppError, type AppErrorCode } from "~/server/app-error";
import { club } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import type { LeagueClubs } from "./coach-market";
import { rerankCoaches } from "./coach-ranking";
import { prospectStars } from "./generations";
import { sortSquad } from "./lineup";
import { lockGamePosition } from "./load-match";
import type { GamePosition } from "./match-flow";
import { loadNationalities } from "./nationalities";
import {
	loadUserTransferWorld,
	loadWindowProgress,
	type TransferHooks,
	writeTransfers,
} from "./transfers";

// --- pure parts -------------------------------------------------------------------------------

/** The window open at a position of the game; null = closed. */
export const openWindowOf = (
	round: number,
	windowPosition: number | null,
): CoachWindow | null =>
	windowPosition !== round
		? null
		: isSummerPosition(round)
			? "summer"
			: "winter";

/** What decides whether the user may trade, besides the trade itself. */
export type TradeFacts = {
	/** Offers of a coach window wait for his decision. */
	offersPending: boolean;
	/** A match is live. */
	live: boolean;
	/** His club; null while he has none. */
	clubId: number | null;
	window: CoachWindow | null;
};

/** Why the user cannot trade now (the first reason in this order); null = he can. */
export function tradeBlock(
	f: TradeFacts,
	requestsWaiting: number,
): AppErrorCode | null {
	if (f.offersPending) return "offersPending";
	if (f.live) return "matchInProgress";
	if (f.clubId === null) return "unemployed";
	if (f.window === null) return "transferWindowClosed";
	return requestsWaiting > 0 ? "transferRequestsPending" : null;
}

/** A stored request the user has not decided yet. */
export type OpenRequest = {
	playerId: number;
	marketValue: number;
	cost: number;
};

export type RequestQueue = {
	/** Requests whose turn came without a club that can buy the player: void, without a cost. */
	lapsed: OpenRequest[];
	/** The rest in settling order, each with the clubs that can buy the player now (the first has one). */
	waiting: (OpenRequest & { buyers: PlannedTransfer[] })[];
};

/**
 * The open requests as they stand now: highest market value first, ties by player id. Only the first
 * one is ever settled, so only the head of the queue lapses.
 */
export function requestQueue(
	open: readonly OpenRequest[],
	input: TransferInput,
	user: TransferClub,
): RequestQueue {
	const waiting = [...open]
		.sort((a, b) => b.marketValue - a.marketValue || a.playerId - b.playerId)
		.map((r) => ({
			...r,
			buyers: buyersFor(input, user, r.playerId, { onRequest: true }),
		}));
	const first = waiting.findIndex((r) => r.buyers.length > 0);
	const lapsed = waiting.splice(0, first < 0 ? waiting.length : first);
	return { lapsed: lapsed.map(({ buyers: _, ...r }) => r), waiting };
}

/** Purchases and sales still allowed in the window; a sale on request does not count. */
export function tradesLeft(
	window: CoachWindow,
	progress: WindowProgress | undefined,
	clubId: number,
) {
	const max = TRANSFERS.limits[window];
	const left = (used: ReadonlyMap<number, number> | undefined) =>
		Math.max(0, max - (used?.get(clubId) ?? 0));
	return {
		purchases: { left: left(progress?.bought), max },
		sales: { left: left(progress?.sold), max },
	};
}

/** The state a decision is made on: the market now, the user's club and his requests. */
export type TradeState = {
	input: TransferInput;
	user: TransferClub;
	waiting: RequestQueue["waiting"];
};

type Refusal = { ok: false; code: AppErrorCode };
type Decision<T> = ({ ok: true } & T) | Refusal;

const refuse = (code: AppErrorCode): Refusal => ({ ok: false, code });

/**
 * The purchase of a player for `price`, the one the user saw (it survives JSON unchanged, so it is
 * compared exactly). Refused with the first of `transferRequestsPending`, `transferLimit`,
 * `transferSquadBounds`, `transferNotPossible` (no AI club sells him), `transferTermsChanged` and
 * `transferTooExpensive` (the reserve must stay).
 */
export function decidePurchase(
	{ input, user, waiting }: TradeState,
	choice: { playerId: number; price: number },
): Decision<{ move: PlannedTransfer }> {
	if (waiting.length > 0) return refuse("transferRequestsPending");
	const { purchases } = tradesLeft(input.window, input.progress, user.clubId);
	if (purchases.left === 0) return refuse("transferLimit");
	if (!canJoin(input.squads.get(user.clubId) ?? [])) {
		return refuse("transferSquadBounds");
	}
	const offer = marketFor(input, user).find(
		(o) => o.playerId === choice.playerId,
	);
	if (!offer) return refuse("transferNotPossible");
	const { wantsAway: _, ...move } = offer;
	if (move.price !== choice.price) return refuse("transferTermsChanged");
	if (spendableOf(user) < move.price) return refuse("transferTooExpensive");
	return { ok: true, move };
}

/**
 * The sale of a player to `clubId` for `income`, the one the user saw. While requests wait only the
 * first of them can be sold (`onRequest`: outside the sales limit), anybody else is refused with
 * `transferRequestsPending`; then `transferLimit`, `transferSquadBounds`, `transferNotPossible` (not
 * his player, or the club does not buy him) and `transferTermsChanged`.
 */
export function decideSale(
	{ input, user, waiting }: TradeState,
	choice: { playerId: number; clubId: number; income: number },
): Decision<{ move: PlannedTransfer; onRequest: boolean }> {
	const [first] = waiting;
	const onRequest = first?.playerId === choice.playerId;
	if (first && !onRequest) return refuse("transferRequestsPending");
	if (!onRequest) {
		const { sales } = tradesLeft(input.window, input.progress, user.clubId);
		if (sales.left === 0) return refuse("transferLimit");
	}
	const squad = input.squads.get(user.clubId) ?? [];
	const player = squad.find((p) => p.playerId === choice.playerId);
	if (!player) return refuse("transferNotPossible");
	if (!canLeave(squad, player)) return refuse("transferSquadBounds");
	const move = buyersFor(input, user, choice.playerId, { onRequest }).find(
		(b) => b.toClubId === choice.clubId,
	);
	if (!move) return refuse("transferNotPossible");
	if (move.income !== choice.income) return refuse("transferTermsChanged");
	return { ok: true, move, onRequest };
}

/**
 * Keeping a player who asks to leave for `cost`, the one the user saw. `transferRequestsPending` for
 * a request behind the first, `transferNotPossible` without one, `transferTermsChanged`,
 * `transferTooExpensive`.
 */
export function decideKeep(
	{ user, waiting }: Pick<TradeState, "user" | "waiting">,
	choice: { playerId: number; cost: number },
): Decision<{ request: OpenRequest }> {
	const at = waiting.findIndex((r) => r.playerId === choice.playerId);
	const request = waiting[at];
	if (!request) return refuse("transferNotPossible");
	if (at > 0) return refuse("transferRequestsPending");
	if (request.cost !== choice.cost) return refuse("transferTermsChanged");
	if (user.points < request.cost) return refuse("transferTooExpensive");
	return { ok: true, request };
}

// --- the view ---------------------------------------------------------------------------------

/** A player as the market shows him; the raw potential stays on the server, only stars leave it. */
export type MarketPlayer = {
	playerId: number;
	name: string;
	/** Raw nationality name; null = unknown. */
	nationality: string | null;
	position: Position;
	/** Full years in the season; null = unknown. */
	age: number | null;
	overall: number;
	/** 1-5 for a prospect; null for everybody else. */
	potentialStars: number | null;
};

/** A club that buys a player now. */
export type MarketBuyer = {
	clubId: number;
	clubName: string;
	tier: number;
	/** The country of its league; null = unknown. */
	country: CareerCountry | null;
	/** What it pays, and what the user gets of it. */
	price: number;
	income: number;
};

export type MarketTrades = ReturnType<typeof tradesLeft>;

export type TransferMarketView = {
	/** Position the view was read at; a trade sends it back. */
	seasonNo: number;
	round: number;
	/** The open window; null = closed. */
	window: CoachWindow | null;
	/** Why the user cannot buy or sell now; null = he can. With `transferRequestsPending` he settles
	 * the first request; with any other code the lists below are empty. */
	block: AppErrorCode | null;
	/** The user's coach points. */
	balance: number;
	/** What a purchase may cost: the balance above the reserve. */
	spendable: number;
	/** Points that must stay after a purchase. */
	reserve: number;
	/** Null while the lists are not read. */
	trades: MarketTrades | null;
	/** Players who ask to leave, in settling order: only the first can be settled. */
	requests: {
		player: MarketPlayer;
		marketValue: number;
		cost: number;
		affordable: boolean;
		/** By income, highest first. */
		clubs: MarketBuyer[];
	}[];
	/** Players the AI clubs would sell, best first; empty without a purchase left. */
	market: (MarketPlayer & {
		clubId: number;
		clubName: string;
		tier: number;
		country: CareerCountry | null;
		price: number;
		/** He asks to leave his club. */
		wantsAway: boolean;
	})[];
	/** The user's squad with the clubs that would buy each player, by income. */
	squad: (MarketPlayer & { starter: boolean; clubs: MarketBuyer[] })[];
	/** Lowest overall of a starter per position in the user's best eleven. */
	weakestStarters: Partial<Record<Position, number>>;
};

/** The players marketLists shows; the requests are of the user's own squad. */
export const listedPlayerIds = ({ input, user }: TradeState): number[] => [
	...marketFor(input, user).map((o) => o.playerId),
	...(input.squads.get(user.clubId) ?? []).map((p) => p.playerId),
];

/** The lists of the market view. */
export function marketLists(
	{ input, user, waiting }: TradeState,
	clubNames: ReadonlyMap<number, string>,
	nationalities: ReadonlyMap<number, string | null> = new Map(),
	/** The league clubs of the season, for their countries. */
	clubs: ReadonlyMap<number, { country: CareerCountry }> = new Map(),
): Pick<
	TransferMarketView,
	| "spendable"
	| "reserve"
	| "trades"
	| "requests"
	| "market"
	| "squad"
	| "weakestStarters"
> {
	const players = new Map(
		[...input.squads.values()].flat().map((p) => [p.playerId, p]),
	);
	const nameOf = (clubId: number) => clubNames.get(clubId) ?? `#${clubId}`;
	const countryOf = (clubId: number) => clubs.get(clubId)?.country ?? null;
	const viewOf = (p: PlayerAttributes): MarketPlayer => {
		const age = input.ages.get(p.playerId) ?? null;
		return {
			playerId: p.playerId,
			name: p.name,
			nationality: nationalities.get(p.playerId) ?? null,
			position: p.position,
			age,
			overall: p.overall,
			potentialStars: prospectStars(p, age),
		};
	};
	const buyerOf = (m: PlannedTransfer): MarketBuyer => ({
		clubId: m.toClubId,
		clubName: nameOf(m.toClubId),
		tier: m.buyerTier,
		country: countryOf(m.toClubId),
		price: m.price,
		income: m.income,
	});
	const squad = sortSquad([...(input.squads.get(user.clubId) ?? [])]);
	const own = { ...user, squad: input.squads.get(user.clubId) ?? [] };
	return {
		spendable: spendableOf(user),
		reserve: purchaseReserve(user.tier),
		trades: tradesLeft(input.window, input.progress, user.clubId),
		requests: waiting.flatMap((r) => {
			const player = players.get(r.playerId);
			if (!player) return [];
			return [
				{
					player: viewOf(player),
					marketValue: r.marketValue,
					cost: r.cost,
					affordable: user.points >= r.cost,
					clubs: r.buyers.map(buyerOf),
				},
			];
		}),
		market: marketFor(input, user)
			.flatMap((o) => {
				const player = players.get(o.playerId);
				if (!player) return [];
				return [
					{
						...viewOf(player),
						clubId: o.fromClubId,
						clubName: nameOf(o.fromClubId),
						tier: o.sellerTier,
						country: countryOf(o.fromClubId),
						price: o.price,
						wantsAway: o.wantsAway,
					},
				];
			})
			.sort((a, b) => b.overall - a.overall || a.playerId - b.playerId),
		squad: squad.map((p) => ({
			...viewOf(p),
			starter: isStarter(own, p.playerId),
			clubs: buyersFor(input, user, p.playerId, { onRequest: false }).map(
				buyerOf,
			),
		})),
		weakestStarters: { ...weakestStarters(own) },
	};
}

// --- database ---------------------------------------------------------------------------------

type HumanFacts = TradeFacts & {
	seasonNo: number;
	round: number;
	points: number;
	/** Requests stored without a decision (void ones included). */
	openRequests: number;
};

/** The facts of the user's trades in one query; null when the game or its human is missing. */
async function loadHumanFacts(
	db: DbOrTx,
	gameId: number,
): Promise<HumanFacts | null> {
	const [h] = await db.execute<{
		season_no: number;
		current_round: number;
		window_position: number | null;
		club_id: number | null;
		points: number;
		live: boolean;
		offers_pending: boolean;
		open_requests: number;
	}>(
		sql`select g.season_no, g.current_round, g.transfer_window_position as window_position,
				h.club_id, h.points,
				exists (select 1 from dugout_game_live_match l
					where l.game_id = g.id and l.status = 'live') as live,
				exists (select 1 from dugout_game_coach_offer o
					where o.game_id = g.id and o.decided_at is null) as offers_pending,
				(select count(*) from dugout_game_leave_request r
					where r.game_id = g.id and r.decision is null)::int as open_requests
			from dugout_game g
			join dugout_game_coach h on h.game_id = g.id and h.is_human
			where g.id = ${gameId}`,
	);
	if (!h) return null;
	return {
		seasonNo: h.season_no,
		round: h.current_round,
		window: openWindowOf(h.current_round, h.window_position),
		clubId: h.club_id,
		points: Number(h.points),
		live: h.live,
		offersPending: h.offers_pending,
		openRequests: Number(h.open_requests),
	};
}

async function loadOpenRequests(
	db: DbOrTx,
	gameId: number,
): Promise<OpenRequest[]> {
	const rows = await db.execute<{
		player_id: number;
		market_value: number;
		cost: number;
	}>(
		sql`select player_id, market_value, cost from dugout_game_leave_request
			where game_id = ${gameId} and decision is null`,
	);
	return rows.map((r) => ({
		playerId: r.player_id,
		marketValue: Number(r.market_value),
		cost: Number(r.cost),
	}));
}

/** The market as stored now, for a user nothing but his requests can block. */
async function loadTradeState(
	db: DbOrTx,
	gameId: number,
	now: WindowTime,
	hooks: TransferHooks,
): Promise<TradeState & { lapsed: OpenRequest[]; clubs: LeagueClubs }> {
	const world = await loadUserTransferWorld(db, gameId, now, hooks);
	if (world === null) throw new AppError("unemployed");
	const { input, user, clubs } = world;
	const open = await loadOpenRequests(db, gameId);
	return { input, user, clubs, ...requestQueue(open, input, user) };
}

/** Stamps the decision on open requests of a game. */
async function decideRequests(
	tx: DbOrTx,
	gameId: number,
	playerIds: readonly number[],
	decision: "kept" | "sold" | "lapsed",
): Promise<void> {
	if (playerIds.length === 0) return;
	const decided = await tx.execute(
		sql`update dugout_game_leave_request set decision = ${decision}
			where game_id = ${gameId} and decision is null
				and player_id = any(${`{${playerIds.join(",")}}`}::int[])
			returning player_id`,
	);
	if (decided.length !== playerIds.length) {
		throw new Error(
			`user-transfers: ${decided.length} of ${playerIds.length} requests decided`,
		);
	}
}

/**
 * The common start of a trade: the game row lock at `at` (`gameNotFound`, `roundMoved`), the reasons
 * of tradeBlock apart from the requests, the market read again under the lock and the void requests
 * stored as lapsed.
 */
async function openTrade(
	tx: DbOrTx,
	gameId: number,
	at: GamePosition,
	hooks: TransferHooks,
) {
	await lockGamePosition(tx, gameId, at);
	const facts = await loadHumanFacts(tx, gameId);
	if (!facts) throw new AppError("gameNotFound");
	const block = tradeBlock(facts, 0);
	if (block !== null) throw new AppError(block);
	// Excluded by tradeBlock; narrows the type.
	if (facts.window === null) throw new AppError("transferWindowClosed");
	const now = { seasonNo: facts.seasonNo, window: facts.window };
	const state = await loadTradeState(tx, gameId, now, hooks);
	await decideRequests(
		tx,
		gameId,
		state.lapsed.map((r) => r.playerId),
		"lapsed",
	);
	return { ...state, at: { ...now, position: facts.round } };
}

/** A finished transfer of the user. */
export type UserTransfer = {
	playerId: number;
	fromClubId: number;
	toClubId: number;
	price: number;
	income: number;
};

const transferOf = (m: PlannedTransfer): UserTransfer => ({
	playerId: m.playerId,
	fromClubId: m.fromClubId,
	toClubId: m.toClubId,
	price: m.price,
	income: m.income,
});

/**
 * The user buys a player at `at`, the position he saw, for the price he saw: the player, the ledger
 * row, the points and ranks. `gameNotFound`, `roundMoved`, a tradeBlock or a decidePurchase code.
 */
export async function buyPlayerInTx(
	tx: DbOrTx,
	gameId: number,
	at: GamePosition,
	choice: { playerId: number; price: number },
	hooks: TransferHooks = {},
): Promise<UserTransfer> {
	const trade = await openTrade(tx, gameId, at, hooks);
	const decided = decidePurchase(trade, choice);
	if (!decided.ok) throw new AppError(decided.code);
	await writeTransfers(tx, gameId, trade.at, [decided.move]);
	await rerankCoaches(tx, gameId, at.seasonNo, { keepPrevRank: true });
	return transferOf(decided.move);
}

/**
 * The user sells a player to an AI club for the income he saw, on the player's request or not; a
 * saved lineup that holds the player is dropped (the formation stays on the coach row).
 * `gameNotFound`, `roundMoved`, a tradeBlock or a decideSale code.
 */
export async function sellPlayerInTx(
	tx: DbOrTx,
	gameId: number,
	at: GamePosition,
	choice: { playerId: number; clubId: number; income: number },
	hooks: TransferHooks = {},
): Promise<UserTransfer & { onRequest: boolean }> {
	const trade = await openTrade(tx, gameId, at, hooks);
	const decided = decideSale(trade, choice);
	if (!decided.ok) throw new AppError(decided.code);
	const { move, onRequest } = decided;
	await writeTransfers(tx, gameId, trade.at, [move]);
	if (onRequest) await decideRequests(tx, gameId, [move.playerId], "sold");
	await rerankCoaches(tx, gameId, at.seasonNo, { keepPrevRank: true });
	await tx.execute(
		sql`delete from dugout_game_lineup where game_id = ${gameId}
			and (starters || bench) @> to_jsonb(${move.playerId}::int)`,
	);
	return { ...transferOf(move), onRequest };
}

/**
 * The user pays the stored cost to keep the player whose request is first, at the cost he saw.
 * `gameNotFound`, `roundMoved`, a tradeBlock or a decideKeep code.
 */
export async function keepPlayerInTx(
	tx: DbOrTx,
	gameId: number,
	at: GamePosition,
	choice: { playerId: number; cost: number },
	hooks: TransferHooks = {},
): Promise<{ playerId: number; cost: number }> {
	const trade = await openTrade(tx, gameId, at, hooks);
	const decided = decideKeep(trade, choice);
	if (!decided.ok) throw new AppError(decided.code);
	const { playerId, cost } = decided.request;
	await decideRequests(tx, gameId, [playerId], "kept");
	await rerankCoaches(tx, gameId, at.seasonNo, { keepPrevRank: true });
	return { playerId, cost };
}

/**
 * Before a round start or a stage: `transferRequestsPending` while a player of the user asks to
 * leave. Requests that are void (requestQueue) are stored as lapsed in a transaction of its own, so
 * they never hold the game up. One indexed query when nothing waits.
 */
export async function settleBeforeStart(db: Db, gameId: number): Promise<void> {
	const [open] = await db.execute(
		sql`select 1 from dugout_game_leave_request
			where game_id = ${gameId} and decision is null limit 1`,
	);
	if (!open) return;
	await db.transaction(async (tx) => {
		await tx.execute(
			sql`select 1 from dugout_game where id = ${gameId} for update`,
		);
		await settleRequests(tx, gameId);
	});
}

/** Under the game row lock: refuses while a request waits, else stores the void ones as lapsed. */
async function settleRequests(tx: DbOrTx, gameId: number): Promise<void> {
	const facts = await loadHumanFacts(tx, gameId);
	if (!facts || facts.openRequests === 0) return;
	// Out of a window nobody can buy the players: every request is void.
	const { lapsed, waiting } =
		facts.window === null || facts.clubId === null
			? { lapsed: await loadOpenRequests(tx, gameId), waiting: [] }
			: await loadTradeState(
					tx,
					gameId,
					{ seasonNo: facts.seasonNo, window: facts.window },
					{},
				);
	if (waiting.length > 0) throw new AppError("transferRequestsPending");
	await decideRequests(
		tx,
		gameId,
		lapsed.map((r) => r.playerId),
		"lapsed",
	);
}

/**
 * Before the user's formation changes, under the game row lock: `transferRequestsPending` while a
 * player asks to leave. The formation decides who is a starter and how strong the club is, so a
 * change could take the interested clubs away and make a request void without a cost.
 */
export async function assertFormationFree(
	tx: DbOrTx,
	gameId: number,
	formation: string,
): Promise<void> {
	const [changed] = await tx.execute(
		sql`select 1 from dugout_game_coach h
			where h.game_id = ${gameId} and h.is_human and h.formation <> ${formation}
				and exists (select 1 from dugout_game_leave_request r
					where r.game_id = h.game_id and r.decision is null)`,
	);
	if (changed) await settleRequests(tx, gameId);
}

/** The transfers screen; null when there is no such game. Never writes. */
export async function loadTransferMarket(
	db: DbOrTx,
	gameId: number,
	hooks: TransferHooks = {},
): Promise<TransferMarketView | null> {
	const facts = await loadHumanFacts(db, gameId);
	if (!facts) return null;
	const { seasonNo, round, window, points } = facts;
	const base = { seasonNo, round, window, balance: points };
	const block = tradeBlock(facts, 0);
	if (block !== null || window === null) {
		return {
			...base,
			block,
			spendable: 0,
			reserve: 0,
			trades: null,
			requests: [],
			market: [],
			squad: [],
			weakestStarters: {},
		};
	}
	const state = await loadTradeState(db, gameId, { seasonNo, window }, hooks);
	const clubIds = state.input.clubs.map((c) => c.clubId);
	const [names, nationalities] = await Promise.all([
		db
			.select({ id: club.id, name: club.name })
			.from(club)
			.where(inArray(club.id, clubIds)),
		loadNationalities(db, listedPlayerIds(state)),
	]);
	return {
		...base,
		block: tradeBlock(facts, state.waiting.length),
		...marketLists(
			state,
			new Map(names.map((n) => [n.id, n.name])),
			nationalities,
			state.clubs,
		),
	};
}

/** The open window on the round screen. */
export type OpenWindowView = {
	window: CoachWindow;
	/** Why the user cannot buy or sell now (as in TransferMarketView); null = he can. */
	block: AppErrorCode | null;
	balance: number;
	trades: MarketTrades;
	/** Players waiting for his decision; the match cannot start before it. */
	requestsLeft: number;
};

/**
 * The window open for the user; null when it is closed or he has no club. The world is read only
 * while a request waits, to leave the void ones out.
 */
export async function loadOpenWindow(
	db: DbOrTx,
	gameId: number,
): Promise<OpenWindowView | null> {
	const facts = await loadHumanFacts(db, gameId);
	if (!facts || facts.window === null || facts.clubId === null) return null;
	const { window, clubId, seasonNo, openRequests } = facts;
	const now = { seasonNo, window };
	const requestsLeft =
		openRequests === 0
			? 0
			: (await loadTradeState(db, gameId, now, {})).waiting.length;
	return {
		window,
		block: tradeBlock(facts, requestsLeft),
		balance: facts.points,
		trades: tradesLeft(
			window,
			await loadWindowProgress(db, gameId, now),
			clubId,
		),
		requestsLeft,
	};
}
