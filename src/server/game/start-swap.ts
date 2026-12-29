// Pre-season swap of a career started at a random club (START_SWAPS = 1; pending rows beyond it, of
// older careers, are ignored): the state of the current swap, a pick, a skip. The draw is the pure
// one of ~/engine/start-swap.ts, recomputed from the stored state on
// every call (deterministic per game and swap number), so a refresh never rerolls and the server
// accepts only a candidate of the current draw. The swap itself exchanges `club_id` of two rows of
// dugout_game_player_attributes (the game's only per-career club of a player).

import { and, asc, eq, inArray, isNull, lte, sql } from "drizzle-orm";

import {
	ATTRIBUTE_IDS,
	type AttributeId,
	type PlayerAttributes,
} from "~/engine/attributes";
import { careerLeagueOf } from "~/engine/career-leagues";
import { ageAt } from "~/engine/player-development";
import {
	drawStartSwapOpen,
	START_SWAPS,
	type StartSwapDraw,
	startSwapSeed,
} from "~/engine/start-swap";
import { isSummerPosition } from "~/engine/world-calendar";
import type { Db } from "~/import/api-football/load";
import { seasonYearOf } from "~/import/world/england";
import { AppError } from "~/server/app-error";
import {
	club,
	game,
	gameCoach,
	gameLineup,
	gameLiveMatch,
	gamePlayerAttributes,
	gameStartSwap,
	player,
} from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { loadGameSquads } from "./player-attributes";
import { POOL_TIER, type StartPlace, startPlaces } from "./world";

export type SwapPlayer = {
	playerId: number;
	name: string;
	position: PlayerAttributes["position"];
	/** Raw nationality name; null = unknown. */
	nationality: string | null;
	/** Age in season 1; null without a birth date. */
	age: number | null;
	clubId: number;
	clubName: string;
	overall: number;
	/** The 18 visible attributes (never the hidden class). */
	attributes: Record<AttributeId, number>;
};

export type StartSwapState =
	| { open: false }
	| {
			open: true;
			swapNo: number;
			total: number;
			leaving: SwapPlayer;
			candidates: SwapPlayer[];
	  };

/**
 * The clubs whose players can come in a swap: the lower half (place > floor(clubs / 2)) of every
 * league one tier above the user's league in the same country, each league by its own places (Spain
 * has two of tier 3). Empty for a club without a place or a country.
 */
export function swapPoolClubs(
	places: ReadonlyMap<number, StartPlace>,
	countryOfClub: ReadonlyMap<number, string>,
	userClubId: number,
): number[] {
	const userTier = places.get(userClubId)?.tier;
	const country = countryOfClub.get(userClubId);
	if (userTier === undefined || country === undefined) return [];
	return [...places]
		.filter(
			([clubId, p]) =>
				p.tier === userTier - 1 &&
				countryOfClub.get(clubId) === country &&
				p.position > Math.floor(p.clubs / 2),
		)
		.map(([clubId]) => clubId);
}

/** A saved lineup with `leavingId` replaced by `incomingId` in the same slot (starters and bench). */
export function replaceLineupId<
	T extends { starters: number[]; bench: number[] },
>(lineup: T, leavingId: number, incomingId: number): T {
	const swap = (ids: number[]) =>
		ids.map((x) => (x === leavingId ? incomingId : x));
	return {
		...lineup,
		starters: swap(lineup.starters),
		bench: swap(lineup.bench),
	};
}

/** The view of a draw: players, clubs and birth dates looked up; a missing player or club is a bug. */
export function buildSwapState(input: {
	swapNo: number;
	draw: StartSwapDraw;
	players: Map<number, PlayerAttributes>;
	clubNames: Map<number, string>;
	birthDates: Map<number, string | null>;
	nationalities: Map<number, string | null>;
}): StartSwapState {
	const view = (playerId: number): SwapPlayer => {
		const p = input.players.get(playerId);
		if (!p) throw new Error(`start swap: player ${playerId} not loaded`);
		const attributes = {} as Record<AttributeId, number>;
		for (const id of ATTRIBUTE_IDS) attributes[id] = p.values[id];
		return {
			playerId,
			name: p.name,
			position: p.position,
			nationality: input.nationalities.get(playerId) ?? null,
			age: ageAt(input.birthDates.get(playerId) ?? null, seasonYearOf(1)),
			clubId: p.clubId,
			clubName: input.clubNames.get(p.clubId) ?? `#${p.clubId}`,
			overall: p.overall,
			attributes,
		};
	};
	return {
		open: true,
		swapNo: input.swapNo,
		total: START_SWAPS,
		leaving: view(input.draw.leavingId),
		candidates: input.draw.candidateIds.map(view),
	};
}

/** Pending swaps that count: rows of older careers beyond START_SWAPS stay unused. */
const pendingSwap = (gameId: number) =>
	and(
		eq(gameStartSwap.gameId, gameId),
		isNull(gameStartSwap.decidedAt),
		lte(gameStartSwap.swapNo, START_SWAPS),
	);

type Current = {
	state: StartSwapState;
	/** Lowest pending swap number; null = nothing to decide or the window is closed. */
	swapNo: number | null;
	leavingId: number | null;
	candidateIds: number[];
	userClubId: number | null;
};

const CLOSED: Current = {
	state: { open: false },
	swapNo: null,
	leavingId: null,
	candidateIds: [],
	userClubId: null,
};

/**
 * The current swap of a game. With `lock` (inside a transaction) the pending rows are locked
 * `for update`, so concurrent decisions serialise.
 */
async function currentSwap(
	tx: DbOrTx,
	gameId: number,
	lock: boolean,
): Promise<Current> {
	const pendingQuery = tx
		.select({
			swapNo: gameStartSwap.swapNo,
			candidates: gameStartSwap.candidates,
		})
		.from(gameStartSwap)
		.where(pendingSwap(gameId))
		.orderBy(asc(gameStartSwap.swapNo));
	const pending = await (lock ? pendingQuery.for("update") : pendingQuery);
	const first = pending[0];
	if (!first) return CLOSED;
	// With `lock` the game row is locked too, as a match start and a step write lock it, so a
	// decision cannot interleave with them.
	const gameQuery = tx
		.select({ seasonNo: game.seasonNo, currentRound: game.currentRound })
		.from(game)
		.where(eq(game.id, gameId));
	const [g] = await (lock ? gameQuery.for("update") : gameQuery);
	// Open until the first league match: at the Community Shield and after it.
	if (g?.seasonNo !== 1 || !isSummerPosition(g.currentRound)) return CLOSED;
	const live = await tx
		.select({ gameId: gameLiveMatch.gameId })
		.from(gameLiveMatch)
		.where(eq(gameLiveMatch.gameId, gameId));
	if (live.length > 0) return CLOSED;
	const [human] = await tx
		.select({ clubId: gameCoach.clubId })
		.from(gameCoach)
		.where(and(eq(gameCoach.gameId, gameId), eq(gameCoach.isHuman, true)));
	const userClubId = human?.clubId ?? null;
	if (userClubId === null) return CLOSED;

	// Real places of season 1 (as the coach start points); the leagues one tier above the user's in
	// his country.
	const fixtures = await tx.execute<{
		competition_season_id: number;
		league_api_id: number;
		tier: number;
		home_club_id: number;
		away_club_id: number;
		home_goals: number | null;
		away_goals: number | null;
	}>(
		sql`select gc.competition_season_id, cs.league_api_id, gc.tier, f.home_club_id,
				f.away_club_id, f.home_goals, f.away_goals
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = 1 and gc.stage = 'league'
				and gc.tier < ${POOL_TIER}`,
	);
	const fixtureClubs = [
		...new Set(fixtures.flatMap((f) => [f.home_club_id, f.away_club_id])),
	];
	const names = await tx
		.select({ id: club.id, name: club.name, sourceKey: club.sourceKey })
		.from(club)
		.where(inArray(club.id, fixtureClubs.length > 0 ? fixtureClubs : [0]));
	const places = startPlaces(
		names.map((n) => ({
			clubId: n.id,
			clubName: n.name,
			sourceKey: n.sourceKey,
		})),
		fixtures.map((f) => ({
			competitionSeasonId: f.competition_season_id,
			tier: f.tier,
			homeClubId: f.home_club_id,
			awayClubId: f.away_club_id,
			homeGoals: f.home_goals,
			awayGoals: f.away_goals,
		})),
	);
	const userTier = places.get(userClubId)?.tier;
	if (userTier === undefined || userTier <= 1) return CLOSED;
	// Resolved once per competition: there are thousands of fixture rows.
	const countries = new Map<number, string>();
	const countryOfClub = new Map<number, string>();
	for (const f of fixtures) {
		let country = countries.get(f.competition_season_id);
		if (country === undefined) {
			country = careerLeagueOf(f.league_api_id).country;
			countries.set(f.competition_season_id, country);
		}
		countryOfClub.set(f.home_club_id, country);
		countryOfClub.set(f.away_club_id, country);
	}
	const poolClubs = swapPoolClubs(places, countryOfClub, userClubId);

	const squads = await loadGameSquads(tx, gameId, [userClubId, ...poolClubs]);
	const squad = squads.get(userClubId) ?? [];
	const pool = poolClubs.flatMap((id) => squads.get(id) ?? []);
	const left = await tx
		.select({
			id: gameStartSwap.leavingPlayerId,
			incomingId: gameStartSwap.incomingPlayerId,
		})
		.from(gameStartSwap)
		.where(
			and(
				eq(gameStartSwap.gameId, gameId),
				sql`${gameStartSwap.incomingPlayerId} is not null`,
			),
		);
	const excludedIds = new Set(
		left.flatMap((r) => (r.id === null ? [] : [r.id])),
	);
	// A player who came in an earlier swap never leaves in a later one.
	const stayingIds = new Set(
		left.flatMap((r) => (r.incomingId === null ? [] : [r.incomingId])),
	);
	const draw = drawStartSwapOpen({
		seed: startSwapSeed(gameId, first.swapNo),
		squad,
		pool,
		excludedIds,
		stayingIds,
		candidates: first.candidates,
	});
	if (!draw) return CLOSED;

	const players = new Map([...squad, ...pool].map((p) => [p.playerId, p]));
	const wanted = [draw.leavingId, ...draw.candidateIds];
	const facts = await tx
		.select({
			id: player.id,
			birthDate: player.birthDate,
			nationality: player.nationality,
		})
		.from(player)
		.where(inArray(player.id, wanted));
	const state = buildSwapState({
		swapNo: first.swapNo,
		draw,
		players,
		clubNames: new Map(names.map((n) => [n.id, n.name])),
		birthDates: new Map(facts.map((p) => [p.id, p.birthDate])),
		nationalities: new Map(facts.map((p) => [p.id, p.nationality])),
	});
	return {
		state,
		swapNo: first.swapNo,
		leavingId: draw.leavingId,
		candidateIds: draw.candidateIds,
		userClubId,
	};
}

/** The swap to decide next, or `{ open: false }` (no pending swap, season/round moved, match exists). */
export async function loadStartSwap(
	db: DbOrTx,
	gameId: number,
): Promise<StartSwapState> {
	return (await currentSwap(db, gameId, false)).state;
}

const invalid = (reason: string) =>
	new AppError("startSwapInvalid", { reason });

/** Number of swaps still pending (0 once decided or the window closed). */
export async function startSwapsLeft(
	db: DbOrTx,
	gameId: number,
): Promise<number> {
	const current = await currentSwap(db, gameId, false);
	if (!current.state.open) return 0;
	const rows = await db
		.select({ swapNo: gameStartSwap.swapNo })
		.from(gameStartSwap)
		.where(pendingSwap(gameId));
	return rows.length;
}

/** Picks `playerId` of the current draw: the two players change clubs, the lineup follows. */
export async function pickStartSwap(
	db: Db,
	gameId: number,
	swapNo: number,
	playerId: number,
): Promise<void> {
	await db.transaction(async (tx) => {
		const cur = await currentSwap(tx, gameId, true);
		if (cur.swapNo === null || cur.leavingId === null) {
			throw invalid("closed");
		}
		if (cur.swapNo !== swapNo) throw invalid("order");
		if (!cur.candidateIds.includes(playerId)) throw invalid("candidate");
		const incoming = cur.state.open
			? cur.state.candidates.find((c) => c.playerId === playerId)
			: undefined;
		if (!incoming || cur.userClubId === null) throw invalid("candidate");
		const leavingId = cur.leavingId;
		await tx
			.update(gamePlayerAttributes)
			.set({
				clubId: sql`case when ${gamePlayerAttributes.playerId} = ${leavingId}::int
					then ${incoming.clubId}::int else ${cur.userClubId}::int end`,
			})
			.where(
				and(
					eq(gamePlayerAttributes.gameId, gameId),
					inArray(gamePlayerAttributes.playerId, [leavingId, playerId]),
				),
			);
		const [lineup] = await tx
			.select()
			.from(gameLineup)
			.where(eq(gameLineup.gameId, gameId));
		if (lineup) {
			const next = replaceLineupId(lineup, leavingId, playerId);
			await tx
				.update(gameLineup)
				.set({ starters: next.starters, bench: next.bench })
				.where(eq(gameLineup.gameId, gameId));
		}
		await tx
			.update(gameStartSwap)
			.set({
				leavingPlayerId: leavingId,
				incomingPlayerId: playerId,
				otherClubId: incoming.clubId,
				decidedAt: sql`now()`,
			})
			.where(
				and(eq(gameStartSwap.gameId, gameId), eq(gameStartSwap.swapNo, swapNo)),
			);
	});
}

/** Skips swap `swapNo` (must be the lowest pending one, window open). */
export async function skipStartSwap(
	db: Db,
	gameId: number,
	swapNo: number,
): Promise<void> {
	await db.transaction(async (tx) => {
		const cur = await currentSwap(tx, gameId, true);
		if (cur.swapNo === null) throw invalid("closed");
		if (cur.swapNo !== swapNo) throw invalid("order");
		await tx
			.update(gameStartSwap)
			.set({ skipped: true, decidedAt: sql`now()` })
			.where(
				and(eq(gameStartSwap.gameId, gameId), eq(gameStartSwap.swapNo, swapNo)),
			);
	});
}

/** Skips every pending swap that counts (swap_no <= START_SWAPS). */
export async function finishStartSwaps(
	db: DbOrTx,
	gameId: number,
): Promise<void> {
	await db
		.update(gameStartSwap)
		.set({ skipped: true, decidedAt: sql`now()` })
		.where(pendingSwap(gameId));
}
