// Transfer windows of a career (FR-032, rules in ~/engine/transfers.ts): the AI coaches buy and
// sell players right after the coach window, in summer (startSeason, before the goals) and in
// winter (the step write that leaves the last league step before the window). transferWindowInput
// is the pure assembly of the engine's input for one country (no market crosses a border: buyers,
// sellers, floors and requests are of one country), loadTransferWorld reads it from the game, and
// runTransferWindow plans, moves the players, writes the ledger dugout_game_transfer and opens the
// window for the user (dugout_game.transfer_window_position): his trades are in user-transfers.ts,
// the requests of his players to leave are stored here (openLeaveRequests). Every sum of the coach
// points counts the ledger and the paid requests (coach-ranking.ts, development.ts).

import { sql } from "drizzle-orm";

import type { PlayerAttributes } from "~/engine/attributes";
import { CAREER_COUNTRIES, type CareerCountry } from "~/engine/career-leagues";
import type { CoachWindow } from "~/engine/coach-market";
import { deriveSeed } from "~/engine/live-match";
import { ageAt } from "~/engine/player-development";
import { createRng } from "~/engine/rng";
import type { FormationId } from "~/engine/tactics";
import {
	arrivalsOf,
	leagueFloors,
	leaveRequests,
	type PlannedTransfer,
	planTransferWindow,
	progressOf,
	type RequestSeeds,
	requestSeeds,
	STREAM_TRANSFERS,
	type TransferClub,
	type TransferInput,
	type WindowTime,
	wantsAwayOf,
} from "~/engine/transfers";
import { seasonYearOf } from "~/import/world/england";
import { game, gameLeaveRequest, gameTransfer } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { coachTactic } from "~/server/engine-input/coaches";
import { countrySeed, type LeagueClubs, loadLeagueClubs } from "./coach-market";
import { rerankCoaches } from "./coach-ranking";
import { loadBirthDates, loadSeedKeys } from "./development";
import { insertMessage } from "./inbox";
import { loadPlayerStates } from "./lineup";
import { loadGameSquads } from "./player-attributes";

// --- pure parts -------------------------------------------------------------------------------

/** Seed of a window's draws: one stream per game, season, window and country. */
export const transferWindowSeed = (
	gameId: number,
	seasonNo: number,
	window: CoachWindow,
	country: CareerCountry,
): number =>
	countrySeed(
		deriveSeed(gameId, STREAM_TRANSFERS, seasonNo, window === "summer" ? 1 : 2),
		country,
	);

/** A coach who holds a club, as the window reads him. */
export type TransferSeat = {
	coachId: number;
	clubId: number;
	isHuman: boolean;
	points: number;
	/** Formation as stored; an unknown one plays the default. */
	formation: string;
};

const leagueOf = (clubId: number, clubs: LeagueClubs) => {
	const league = clubs.get(clubId);
	if (league === undefined) {
		throw new Error(`transfers: club ${clubId} is in no league of the season`);
	}
	return league;
};

const clubOf = (seat: TransferSeat, clubs: LeagueClubs): TransferClub => ({
	clubId: seat.clubId,
	coachId: seat.coachId,
	tier: leagueOf(seat.clubId, clubs).tier,
	points: seat.points,
	formation: coachTactic(seat.formation).formation,
});

/** The user's club as the engine takes it; null while he holds none. */
export function userClubOf(
	seats: readonly TransferSeat[],
	clubs: LeagueClubs,
): TransferClub | null {
	const seat = seats.find((s) => s.isHuman);
	return seat ? clubOf(seat, clubs) : null;
}

/**
 * The engine's input of a window in one country (`clubs`: the league clubs of the season, of every
 * country). Buyers and sellers are the clubs of the AI coaches in `seats`: the human's club and a
 * club without a coach are left out. The floors come from every club of a tier of the country, those
 * clubs included. Players with matches to miss
 * through injury do not move. Ages are full years in `seasonYear`.
 */
export function transferWindowInput(input: {
	window: CoachWindow;
	country: CareerCountry;
	seasonYear: number;
	seats: readonly TransferSeat[];
	clubs: LeagueClubs;
	squads: ReadonlyMap<number, PlayerAttributes[]>;
	birthDates: ReadonlyMap<number, string | null>;
	states: ReadonlyMap<number, { injuredFor: number }>;
}): TransferInput {
	const { clubs, country } = input;
	const squads = new Map<number, PlayerAttributes[]>();
	const formations = new Map<number, FormationId>(
		input.seats.map((s) => [s.clubId, coachTactic(s.formation).formation]),
	);
	const squadsByTier = new Map<number, Map<number, PlayerAttributes[]>>();
	const ages = new Map<number, number | null>();
	for (const [clubId, league] of clubs) {
		if (league.country !== country) continue;
		const squad = input.squads.get(clubId) ?? [];
		squads.set(clubId, squad);
		const ofTier = squadsByTier.get(league.tier) ?? new Map();
		squadsByTier.set(league.tier, ofTier.set(clubId, squad));
		for (const p of squad) {
			ages.set(
				p.playerId,
				ageAt(input.birthDates.get(p.playerId) ?? null, input.seasonYear),
			);
		}
	}
	return {
		window: input.window,
		clubs: input.seats
			.filter(
				(s) => !s.isHuman && leagueOf(s.clubId, clubs).country === country,
			)
			.map((s) => clubOf(s, clubs)),
		squads,
		ages,
		injuredIds: new Set(
			[...input.states].flatMap(([id, s]) => (s.injuredFor > 0 ? [id] : [])),
		),
		floors: leagueFloors(squadsByTier, formations),
	};
}

/**
 * Test hook of the transfer functions, for career:smoke only (the routers never pass it): the given
 * players ask to leave whatever their time at the club and their draws. The other conditions stay: a
 * request of the user's player is stored only when a club can buy him.
 */
export type TransferHooks = { forceLeaveRequests?: readonly number[] };

/** A ledger row without the engine's `onRequest`, which has no column. */
export function ledgerRow({ onRequest: _, ...move }: PlannedTransfer) {
	return move;
}

// --- database ---------------------------------------------------------------------------------

/** Postgres array literal of ids. */
const idArray = (ids: number[]) => `{${ids.join(",")}}`;

/** Moves of a window so far (in order) and the players the user sold on request. */
export async function loadWindowProgress(
	db: DbOrTx,
	gameId: number,
	{ seasonNo, window }: WindowTime,
) {
	const moves = await db
		.select({
			playerId: gameTransfer.playerId,
			fromClubId: gameTransfer.fromClubId,
			toClubId: gameTransfer.toClubId,
		})
		.from(gameTransfer)
		.where(
			sql`${gameTransfer.gameId} = ${gameId} and ${gameTransfer.seasonNo} = ${seasonNo}
				and ${gameTransfer.window} = ${window}`,
		);
	const sold = await db.execute<{ player_id: number }>(
		sql`select player_id from dugout_game_leave_request
			where game_id = ${gameId} and season_no = ${seasonNo} and "window" = ${window}
				and decision = 'sold'`,
	);
	return progressOf(moves, new Set(sold.map((r) => r.player_id)));
}

/** Since when the players with a ledger row are at their clubs (arrivalsOf); exported for career:smoke. */
export async function loadArrivals(
	db: DbOrTx,
	gameId: number,
): Promise<Map<number, WindowTime>> {
	const rows = await db.execute<{
		player_id: number;
		season_no: number;
		window: CoachWindow;
	}>(
		sql`select player_id, season_no, "window" from dugout_game_transfer
			where game_id = ${gameId}
			union all
			select player_id, season_no, 'summer' from dugout_game_generation
			where game_id = ${gameId} and kind = 'joined'`,
	);
	return arrivalsOf(
		rows.map((r) => ({
			playerId: r.player_id,
			seasonNo: r.season_no,
			window: r.window,
		})),
	);
}

export type TransferWorld = {
	/** The window as it stands now: the AI clubs, the moves made so far and who asks to leave. */
	input: TransferInput;
	/** Seeds of the players' requests (keepShare). */
	seedOf: RequestSeeds;
};

/** The coaches who hold a club and the leagues of the season. */
async function loadSeats(db: DbOrTx, gameId: number, seasonNo: number) {
	const rows = await db.execute<{
		coach_id: number;
		club_id: number;
		is_human: boolean;
		points: number;
		formation: string;
	}>(
		sql`select id as coach_id, club_id, is_human, points, formation
			from dugout_game_coach
			where game_id = ${gameId} and club_id is not null`,
	);
	const seats: TransferSeat[] = rows.map((s) => ({
		coachId: s.coach_id,
		clubId: s.club_id,
		isHuman: s.is_human,
		points: Number(s.points),
		formation: s.formation,
	}));
	return { seats, clubs: await loadLeagueClubs(db, gameId, seasonNo) };
}

/**
 * The market of one country in a window as stored now, in a constant number of queries. Injuries are
 * the stored states. The floors and the players who ask to leave are computed again on every read:
 * the same draws, and nobody who arrived in this window asks.
 */
async function loadTransferWorld(
	db: DbOrTx,
	gameId: number,
	now: WindowTime,
	country: CareerCountry,
	{ seats, clubs }: Awaited<ReturnType<typeof loadSeats>>,
	hooks: TransferHooks,
): Promise<TransferWorld> {
	const input = transferWindowInput({
		window: now.window,
		country,
		seasonYear: seasonYearOf(now.seasonNo),
		seats,
		clubs,
		squads: await loadGameSquads(
			db,
			gameId,
			[...clubs].flatMap(([id, c]) => (c.country === country ? [id] : [])),
		),
		birthDates: await loadBirthDates(db, gameId),
		states: await loadPlayerStates(db, gameId),
	});
	const seedKeys = await loadSeedKeys(db, gameId);
	const seedOf = requestSeeds(gameId, now, (id) => seedKeys.get(id) ?? id);
	const wantsAway = wantsAwayOf({
		now,
		squads: input.squads,
		arrivals: await loadArrivals(db, gameId),
		injuredIds: input.injuredIds,
		seedOf,
	});
	for (const id of hooks.forceLeaveRequests ?? []) wantsAway.add(id);
	return {
		input: {
			...input,
			wantsAway,
			progress: await loadWindowProgress(db, gameId, now),
		},
		seedOf,
	};
}

/** The user's club and the market of its country; null while he holds no club. */
export async function loadUserTransferWorld(
	db: DbOrTx,
	gameId: number,
	now: WindowTime,
	hooks: TransferHooks = {},
): Promise<(TransferWorld & { user: TransferClub }) | null> {
	const world = await loadSeats(db, gameId, now.seasonNo);
	const user = userClubOf(world.seats, world.clubs);
	if (user === null) return null;
	const { country } = leagueOf(user.clubId, world.clubs);
	return {
		...(await loadTransferWorld(db, gameId, now, country, world, hooks)),
		user,
	};
}

/**
 * Moves the players (each must still be at the club he leaves, else it throws) and appends the
 * ledger rows after the last one of the window, in the caller's transaction. The caller re-ranks
 * the coaches.
 */
export async function writeTransfers(
	tx: DbOrTx,
	gameId: number,
	at: WindowTime & { position: number },
	moves: readonly PlannedTransfer[],
): Promise<void> {
	const moved = await tx.execute(
		sql`update dugout_game_player_attributes a set club_id = v.to_club_id
			from unnest(
				${idArray(moves.map((m) => m.playerId))}::int[],
				${idArray(moves.map((m) => m.fromClubId))}::int[],
				${idArray(moves.map((m) => m.toClubId))}::int[]
			) as v(player_id, from_club_id, to_club_id)
			where a.game_id = ${gameId} and a.player_id = v.player_id
				and a.club_id = v.from_club_id
			returning a.player_id`,
	);
	if (moved.length !== moves.length) {
		throw new Error(
			`transfers: ${moved.length} of ${moves.length} players moved`,
		);
	}
	const [last] = await tx.execute<{ seq: number }>(
		sql`select coalesce(max(seq), 0)::int as seq from dugout_game_transfer
			where game_id = ${gameId} and season_no = ${at.seasonNo} and "window" = ${at.window}`,
	);
	const seq = Number(last?.seq ?? 0);
	// At most 3 purchases per club of the world: far below the 65k parameters of a statement.
	await tx.insert(gameTransfer).values(
		moves.map((m, i) => ({
			gameId,
			seasonNo: at.seasonNo,
			window: at.window,
			position: at.position,
			seq: seq + i + 1,
			...ledgerRow(m),
		})),
	);
}

/**
 * Stores the requests of the user's players to leave (leaveRequests), once per window: when it has
 * run and he holds a club with no offers to decide, otherwise after his decision (decideOffers).
 * Does nothing while an offer waits or he has no club.
 */
export async function openLeaveRequests(
	tx: DbOrTx,
	gameId: number,
	at: WindowTime & { position: number },
	hooks: TransferHooks = {},
): Promise<void> {
	const [ready] = await tx.execute(
		sql`select 1 from dugout_game_coach h
			where h.game_id = ${gameId} and h.is_human and h.club_id is not null
				and not exists (
					select 1 from dugout_game_coach_offer o
					where o.game_id = h.game_id and o.decided_at is null
				)`,
	);
	if (!ready) return;
	const world = await loadUserTransferWorld(tx, gameId, at, hooks);
	if (world === null) return;
	const { input, user, seedOf } = world;
	const requests = leaveRequests(input, user, seedOf);
	if (requests.length === 0) return;
	await tx.insert(gameLeaveRequest).values(
		requests.map((r) => ({
			gameId,
			seasonNo: at.seasonNo,
			window: at.window,
			position: at.position,
			coachId: user.coachId,
			clubId: user.clubId,
			...r,
		})),
	);
}

/**
 * Runs the transfer window of season `seasonNo` inside the caller's transaction, after the coach
 * window of the same season, window and `position` (balances and coaches as it left them, in
 * summer the tiers after promotion and relegation), once per country in the order of
 * CAREER_COUNTRIES. Injuries are the stored states: in winter after
 * the step's matches and training, in summer those carried over from the finished season. When
 * somebody moves: the players change club, the ledger rows, points and ranks (rank changes of the
 * step kept) and one `transfers` message. Paid at `position`, i.e. before its matches. A club
 * offered to the human has traded only if it still had its AI coach. Then the window is open for
 * the user, also when nobody moved, and the requests of his players are stored (openLeaveRequests).
 * The caller's position guard makes a repeat throw `roundMoved` and roll back.
 */
export async function runTransferWindow(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	window: CoachWindow,
	position: number,
	hooks: TransferHooks = {},
): Promise<PlannedTransfer[]> {
	const at = { seasonNo, window, position };
	await tx
		.update(game)
		.set({ transferWindowPosition: position })
		.where(sql`${game.id} = ${gameId}`);
	const world = await loadSeats(tx, gameId, seasonNo);
	const present = new Set([...world.clubs.values()].map((c) => c.country));
	const moves: PlannedTransfer[] = [];
	for (const country of CAREER_COUNTRIES.filter((c) => present.has(c))) {
		const { input } = await loadTransferWorld(
			tx,
			gameId,
			at,
			country,
			world,
			hooks,
		);
		const planned = planTransferWindow(
			input,
			createRng(transferWindowSeed(gameId, seasonNo, window, country)),
		);
		if (planned.length > 0) await writeTransfers(tx, gameId, at, planned);
		moves.push(...planned);
	}
	if (moves.length > 0) {
		await rerankCoaches(tx, gameId, seasonNo, { keepPrevRank: true });
		await insertMessage(tx, gameId, {
			kind: "transfers",
			seasonNo,
			position,
			params: { window, count: moves.length },
		});
	}
	await openLeaveRequests(tx, gameId, at, hooks);
	return moves;
}
