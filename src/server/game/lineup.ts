// Lineup logic for the squad screen: `validateLineup`, `aiProposal` and the availability helpers
// are pure; `loadClubSquad` / `loadPlayerStates` are the thin DB layer (stored attributes of the
// human's club, stored player state of the game).

import { sql } from "drizzle-orm";
import type { PlayerAttributes } from "~/engine/attributes";
import { careerLeagueOf } from "~/engine/career-leagues";
import {
	beforeRound,
	effectiveOverall,
	freshState,
	type PlayerState,
} from "~/engine/player-state";
import {
	bestElevenFor,
	FORMATIONS,
	type FormationId,
	type Style,
} from "~/engine/tactics";
import { CALENDAR, roundAtStep } from "~/engine/world-calendar";
import type { Db } from "~/import/api-football/load";
import { AppError, type AppErrorData, appError } from "~/server/app-error";
import type { DbOrTx } from "~/server/db/types";
import { loadCareer, loadTotalRounds } from "./load-career";
import { loadGameSquads } from "./player-attributes";
import { coachEffectOf } from "./ranking";

export const FORMATION_IDS = Object.keys(FORMATIONS) as [
	FormationId,
	...FormationId[],
];
export const STYLE_IDS = [
	"attacking",
	"balanced",
	"defensive",
] as const satisfies readonly Style[];

const STARTERS = 11;
const MAX_BENCH = 9;

export type LineupInput = {
	formation: string;
	style: string;
	starters: number[];
	bench: number[];
};

export type LineupProposal = {
	formation: FormationId;
	style: Style;
	starters: number[];
	bench: number[];
};

export type LineupValidation =
	| { ok: true }
	| { ok: false; error: AppErrorData };

const hasDuplicates = (ids: number[]) => new Set(ids).size !== ids.length;

export function validateLineup(
	input: LineupInput,
	squadIds: Set<number>,
): LineupValidation {
	const fail = (error: AppErrorData): LineupValidation => ({
		ok: false,
		error,
	});
	if (!Object.hasOwn(FORMATIONS, input.formation))
		return fail(appError("unknownFormation"));
	if (!(STYLE_IDS as readonly string[]).includes(input.style)) {
		return fail(appError("unknownStyle"));
	}
	if (input.starters.length !== STARTERS) {
		return fail(appError("lineupSize", { n: STARTERS }));
	}
	if (hasDuplicates(input.starters)) {
		return fail(appError("starterDuplicate"));
	}
	if (input.starters.some((id) => !squadIds.has(id))) {
		return fail(appError("starterNotInSquad"));
	}
	if (input.bench.length > MAX_BENCH) {
		return fail(appError("benchSize", { max: MAX_BENCH }));
	}
	if (hasDuplicates(input.bench)) {
		return fail(appError("benchDuplicate"));
	}
	if (input.bench.some((id) => !squadIds.has(id))) {
		return fail(appError("benchNotInSquad"));
	}
	const starters = new Set(input.starters);
	if (input.bench.some((id) => starters.has(id))) {
		return fail(appError("starterOnBench"));
	}
	return { ok: true };
}

export const POSITION_ORDER: Record<PlayerAttributes["position"], number> = {
	Goalkeeper: 0,
	Defender: 1,
	Midfielder: 2,
	Attacker: 3,
};

/** UI order: Goalkeeper, Defender, Midfielder, Attacker, then overall descending. */
export function sortSquad(squad: PlayerAttributes[]): PlayerAttributes[] {
	return [...squad].sort(
		(a, b) =>
			POSITION_ORDER[a.position] - POSITION_ORDER[b.position] ||
			b.overall - a.overall ||
			a.playerId - b.playerId,
	);
}

/**
 * AI lineup for a formation: starters in slot order (best eleven), bench of the 9 best remaining
 * by overall. With a squad too small to fill 11 slots the starters list is short, which
 * validateLineup rejects (PL squads always fill).
 */
export function aiProposal(
	squad: PlayerAttributes[],
	formation: FormationId,
): LineupProposal {
	const starters = bestElevenFor(squad, formation).flatMap((s) =>
		s.player ? [s.player.playerId] : [],
	);
	const taken = new Set(starters);
	const bench = squad
		.filter((p) => !taken.has(p.playerId))
		.sort((a, b) => b.overall - a.overall || a.playerId - b.playerId)
		.slice(0, MAX_BENCH)
		.map((p) => p.playerId);
	return { formation, style: "balanced", starters, bench };
}

/** Player state for the squad screen: kickoff fitness of the coming round, matches still to miss. */
export type PlayerStatus = {
	/** Fitness at the next kickoff (stored fitness + recovery before the round), 0-100. */
	fitness: number;
	form: number;
	/** Yellow cards counted toward a ban (stored). */
	yellowCount: number;
	/** Club matches still to miss (the coming one included). */
	injuredFor: number;
	suspendedFor: number;
	available: boolean;
	/** Overall for the coming round (fitness and form applied), one decimal. */
	effectiveOverall: number;
};

const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * The squad as it enters the coming round: `beforeRound` on the stored state (missing =
 * freshState), availability judged on the stored state, effectiveOverall on the recovered state
 * — the same rules as prepareRound / the batch season.
 */
export function squadForRound(
	squad: PlayerAttributes[],
	states: Map<number, PlayerState>,
): {
	/** Every squad player with its status (base attributes unchanged). */
	withStatus: (PlayerAttributes & { status: PlayerStatus })[];
	/** Available players only, overall = effectiveOverall (input for aiProposal / teamRatings). */
	available: PlayerAttributes[];
	/** Every squad player with overall = effectiveOverall (for ratings of any lineup). */
	effective: PlayerAttributes[];
} {
	const withStatus: (PlayerAttributes & { status: PlayerStatus })[] = [];
	const available: PlayerAttributes[] = [];
	const effective: PlayerAttributes[] = [];
	for (const p of squad) {
		const stored = states.get(p.playerId) ?? freshState();
		const { state, available: ok } = beforeRound(stored, true);
		const overall = effectiveOverall(p, state);
		withStatus.push({
			...p,
			status: {
				fitness: round1(state.fitness),
				form: Math.round(state.form * 100) / 100,
				yellowCount: stored.yellowCount,
				injuredFor: stored.injuredFor,
				suspendedFor: stored.suspendedFor,
				available: ok,
				effectiveOverall: round1(overall),
			},
		});
		effective.push({ ...p, overall });
		if (ok) available.push({ ...p, overall });
	}
	return { withStatus, available, effective };
}

/** Why a player misses the coming round: injury or suspension, matches still to miss. */
export type UnavailableReason = {
	kind: "injury" | "suspension";
	matches: number;
};

/** Why a player cannot play the coming round (injury first), null when available. */
export function unavailableReason(
	stored: PlayerState | undefined,
): UnavailableReason | null {
	const s = stored ?? freshState();
	if (s.injuredFor > 0) return { kind: "injury", matches: s.injuredFor };
	if (s.suspendedFor > 0) {
		return { kind: "suspension", matches: s.suspendedFor };
	}
	return null;
}

/** `playerUnavailable` for every injured or suspended player of a lineup, starters first. */
export function unavailablePlayers(
	lineup: { starters: number[]; bench: number[] },
	squad: PlayerAttributes[],
	states: Map<number, PlayerState>,
): AppErrorData[] {
	const byId = new Map(squad.map((p) => [p.playerId, p]));
	return [...lineup.starters, ...lineup.bench].flatMap((id) => {
		const reason = unavailableReason(states.get(id));
		if (!reason) return [];
		return [
			appError("playerUnavailable", {
				where: lineup.starters.includes(id) ? "starters" : "bench",
				name: byId.get(id)?.name ?? `#${id}`,
				reason: appError(
					reason.kind === "injury"
						? "unavailableInjury"
						: "unavailableSuspension",
					{ n: reason.matches },
				),
			}),
		];
	});
}

/** Rejects injured or suspended starters and bench players (first one found, starters first). */
export function validateAvailability(
	lineup: { starters: number[]; bench: number[] },
	squad: PlayerAttributes[],
	states: Map<number, PlayerState>,
): LineupValidation {
	const [error] = unavailablePlayers(lineup, squad, states);
	return error ? { ok: false, error } : { ok: true };
}

/**
 * Stored player state of a game, of every player or of `playerIds` (players without a row are
 * fresh). By id, not by a subquery on the clubs: in a new game without statistics Postgres joined
 * it with a nested loop (about 2 s).
 */
export async function loadPlayerStates(
	db: DbOrTx,
	gameId: number,
	playerIds?: number[],
): Promise<Map<number, PlayerState>> {
	const rows = await db.execute<{
		player_id: number;
		fitness: number;
		form: number;
		yellow_count: number;
		suspended_for: number;
		injured_for: number;
	}>(
		sql`select player_id, fitness, form, yellow_count, suspended_for, injured_for
			from dugout_game_player_state where game_id = ${gameId}${
				playerIds === undefined
					? sql``
					: sql` and player_id = any(${`{${playerIds.join(",")}}`}::int[])`
			}`,
	);
	return new Map(
		rows.map((r) => [
			r.player_id,
			{
				fitness: Number(r.fitness),
				form: Number(r.form),
				yellowCount: r.yellow_count,
				suspendedFor: r.suspended_for,
				injuredFor: r.injured_for,
			},
		]),
	);
}

/**
 * The human's club squad from the career's stored attributes (loadGameSquads: the players
 * at the club now, whatever its league, so it stays complete after a promotion or relegation). Null
 * when the game does not exist or the club has no stored players; AppError
 * `careerAttributesMissing` when the game has no stored attributes, `unemployed` while the human
 * has no club.
 */
export async function loadClubSquad(
	db: DbOrTx,
	gameId: number,
): Promise<{
	game: { clubId: number; currentRound: number };
	/** League round of the user's next league match and the league's rounds (yellow-ban thresholds). */
	league: { round: number; totalRounds: number };
	squad: PlayerAttributes[];
	states: Map<number, PlayerState>;
	/** Rating shift of the user's coach (coachEffectOf), unrounded. */
	coachEffect: number;
} | null> {
	const career = await loadCareer(db, gameId);
	if (!career) return null;
	const { clubId } = career.human;
	if (clubId === null) throw new AppError("unemployed");
	const squad = (await loadGameSquads(db, gameId, clubId)).get(clubId);
	if (!squad || squad.length === 0) return null;
	const totalRounds =
		(await loadTotalRounds(db, career.human.competitionSeasonId)) ?? 38;
	const leagueRound = roundAtStep(
		CALENDAR.upcomingLeagueStep(career.step),
		totalRounds,
		careerLeagueOf(career.human.leagueApiId).country,
	);
	return {
		game: { clubId, currentRound: career.step },
		league: { round: leagueRound, totalRounds },
		squad,
		states: await loadPlayerStates(db, gameId),
		coachEffect: coachEffectOf(career.human),
	};
}

/** Minutes played in the career of a game by one player (sums of game_player_match.minutes). */
export type CareerMinutesRow = {
	playerId: number;
	seasonMinutes: number;
	careerMinutes: number;
};

/**
 * The squad without the import `minutes` (they stay server-side for attributes and goals) plus
 * the minutes played in the career: the current season and all seasons. No rows = 0 / 0.
 */
export function withCareerMinutes<T extends { playerId: number }>(
	squad: T[],
	rows: CareerMinutesRow[],
): (Omit<T, "minutes"> & { seasonMinutes: number; careerMinutes: number })[] {
	const byPlayer = new Map(rows.map((r) => [r.playerId, r]));
	return squad.map((p) => {
		const { minutes: _import, ...rest } = p as T & { minutes?: number };
		const r = byPlayer.get(p.playerId);
		return {
			...(rest as Omit<T, "minutes">),
			seasonMinutes: r?.seasonMinutes ?? 0,
			careerMinutes: r?.careerMinutes ?? 0,
		};
	});
}

/** One grouped query: minutes per player in the game's current season and in all its seasons. */
export async function loadCareerMinutes(
	db: Db,
	gameId: number,
	playerIds: number[],
): Promise<CareerMinutesRow[]> {
	if (playerIds.length === 0) return [];
	const rows = await db.execute<{
		player_id: number;
		season_minutes: string | number;
		career_minutes: string | number;
	}>(
		sql`select m.player_id,
				coalesce(sum(m.minutes) filter (where m.season_no = g.season_no), 0) as season_minutes,
				coalesce(sum(m.minutes), 0) as career_minutes
			from dugout_game_player_match m
			join dugout_game g on g.id = m.game_id
			where m.game_id = ${gameId}
				and m.player_id in (${sql.join(
					playerIds.map((id) => sql`${id}`),
					sql`, `,
				)})
			group by m.player_id`,
	);
	return rows.map((r) => ({
		playerId: r.player_id,
		seasonMinutes: Number(r.season_minutes),
		careerMinutes: Number(r.career_minutes),
	}));
}
