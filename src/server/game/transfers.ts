// Transfer windows of a career (FR-032, rules in ~/engine/transfers.ts): the AI coaches buy and
// sell players right after the coach window, in summer (startSeason, before the goals) and in
// winter (the step write that leaves the last league step before the window). transferWindowInput
// is the pure assembly of the engine's input, runTransferWindow the DB layer: it loads the world
// once, plans, moves the players and writes the ledger dugout_game_transfer. Every sum of the coach
// points counts the ledger (coach-ranking.ts, development.ts).

import { sql } from "drizzle-orm";

import type { PlayerAttributes } from "~/engine/attributes";
import type { CoachWindow } from "~/engine/coach-market";
import { deriveSeed } from "~/engine/live-match";
import { ageAt } from "~/engine/player-development";
import { createRng } from "~/engine/rng";
import type { FormationId } from "~/engine/tactics";
import {
	leagueFloors,
	type PlannedTransfer,
	planTransferWindow,
	STREAM_TRANSFERS,
	type TransferInput,
} from "~/engine/transfers";
import { seasonYearOf } from "~/import/world/england";
import { gameTransfer } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { coachTactic } from "~/server/engine-input/coaches";
import { loadLeagueTiers } from "./coach-market";
import { rerankCoaches } from "./coach-ranking";
import { loadBirthDates } from "./development";
import { insertMessage } from "./inbox";
import { loadPlayerStates } from "./lineup";
import { loadGameSquads } from "./player-attributes";

// --- pure parts -------------------------------------------------------------------------------

/** Seed of a window's draws: one stream per game, season and window. */
export const transferWindowSeed = (
	gameId: number,
	seasonNo: number,
	window: CoachWindow,
): number =>
	deriveSeed(gameId, STREAM_TRANSFERS, seasonNo, window === "summer" ? 1 : 2);

/** A coach who holds a club, as the window reads him. */
export type TransferSeat = {
	coachId: number;
	clubId: number;
	isHuman: boolean;
	points: number;
	/** Formation as stored; an unknown one plays the default. */
	formation: string;
};

/**
 * The engine's input of a window. Buyers and sellers are the clubs of the AI coaches in `seats`:
 * the human's club and a club without a coach are left out. The floors come from every club of a
 * tier (`tiers`: club -> tier of the season), those clubs included. Players with matches to miss
 * through injury do not move. Ages are full years in `seasonYear`.
 */
export function transferWindowInput(input: {
	window: CoachWindow;
	seasonYear: number;
	seats: readonly TransferSeat[];
	tiers: ReadonlyMap<number, number>;
	squads: ReadonlyMap<number, PlayerAttributes[]>;
	birthDates: ReadonlyMap<number, string | null>;
	states: ReadonlyMap<number, { injuredFor: number }>;
}): TransferInput {
	const { tiers, squads } = input;
	const formations = new Map<number, FormationId>(
		input.seats.map((s) => [s.clubId, coachTactic(s.formation).formation]),
	);
	const squadsByTier = new Map<number, Map<number, PlayerAttributes[]>>();
	const ages = new Map<number, number | null>();
	for (const [clubId, tier] of tiers) {
		const squad = squads.get(clubId) ?? [];
		const clubs = squadsByTier.get(tier) ?? new Map();
		squadsByTier.set(tier, clubs.set(clubId, squad));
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
			.filter((s) => !s.isHuman)
			.map((s) => {
				const tier = tiers.get(s.clubId);
				if (tier === undefined) {
					throw new Error(
						`transfers: club ${s.clubId} is in no league of the season`,
					);
				}
				return {
					clubId: s.clubId,
					coachId: s.coachId,
					tier,
					points: s.points,
					formation: coachTactic(s.formation).formation,
				};
			}),
		squads,
		ages,
		injuredIds: new Set(
			[...input.states].flatMap(([id, s]) => (s.injuredFor > 0 ? [id] : [])),
		),
		floors: leagueFloors(squadsByTier, formations),
	};
}

// --- database ---------------------------------------------------------------------------------

/** Postgres array literal of ids. */
const idArray = (ids: number[]) => `{${ids.join(",")}}`;

/**
 * Runs the transfer window of season `seasonNo` inside the caller's transaction, after the coach
 * window of the same season, window and `position` (balances and coaches as it left them, in
 * summer the tiers after promotion and relegation). Injuries are the stored states: in winter after
 * the step's matches and training, in summer those carried over from the finished season. The world
 * is read in a constant number of queries. When somebody moves: the players change club in one
 * statement (each must still be at the club he leaves, else it throws), the ledger rows, points and
 * ranks (rank changes of the step kept) and one `transfers` message. Paid at `position`, i.e.
 * before its matches. A club offered to the human has traded only if it still had its AI coach.
 * The caller's position guard makes a repeat throw `roundMoved` and roll back.
 */
export async function runTransferWindow(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	window: CoachWindow,
	position: number,
): Promise<PlannedTransfer[]> {
	const seats = await tx.execute<{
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
	const moves = planTransferWindow(
		transferWindowInput({
			window,
			seasonYear: seasonYearOf(seasonNo),
			seats: seats.map((s) => ({
				coachId: s.coach_id,
				clubId: s.club_id,
				isHuman: s.is_human,
				points: Number(s.points),
				formation: s.formation,
			})),
			tiers: await loadLeagueTiers(tx, gameId, seasonNo),
			squads: await loadGameSquads(tx, gameId),
			birthDates: await loadBirthDates(tx, gameId),
			states: await loadPlayerStates(tx, gameId),
		}),
		createRng(transferWindowSeed(gameId, seasonNo, window)),
	);
	if (moves.length === 0) return moves;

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
	// At most 3 purchases per club of the world: far below the 65k parameters of a statement.
	await tx.insert(gameTransfer).values(
		moves.map((m, i) => ({
			gameId,
			seasonNo,
			window,
			seq: i + 1,
			position,
			...m,
		})),
	);
	await rerankCoaches(tx, gameId, seasonNo, { keepPrevRank: true });
	await insertMessage(tx, gameId, {
		kind: "transfers",
		seasonNo,
		position,
		params: { window, count: moves.length },
	});
	return moves;
}
