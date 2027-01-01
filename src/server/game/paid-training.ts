// Paid training sessions (rules in ~/engine/paid-training.ts): a coach pays coach points for a team
// or an individual session, at most one per league step and PAID_TRAINING.maxSessionsPerSeason per
// season. Two entry points share one write helper: the human's purchase (payTrainingInTx) and the
// AI coaches' sessions in the step write (runAiTraining). The ledger is dugout_game_training_session; every sum of the coach points
// subtracts its costs (coach-ranking.ts, development.ts). The keys, the availability, the choice of
// the AI coaches and the view shapes are pure (tested without a database).

import { and, count, eq, inArray, sql } from "drizzle-orm";

import type { AttributeId, PlayerAttributes } from "~/engine/attributes";
import {
	careerLeagueOf,
	isMarketCountry,
	MARKET_COUNTRIES,
} from "~/engine/career-leagues";
import { deriveSeed } from "~/engine/live-match";
import {
	aiChoice,
	aiWantsSession,
	canAfford,
	PAID_TRAINING,
	runSession,
	STREAM_TRAINING,
	sessionPrice,
	sessionsLeft,
	TRAINING_AREAS,
	type TrainingChoice,
	type TrainingGain,
	type TrainingInjury,
	type TrainingStates,
	trainees,
} from "~/engine/paid-training";
import type { TrainingArea } from "~/engine/player-development";
import { freshState } from "~/engine/player-state";
import { createRng } from "~/engine/rng";
import { CALENDAR, lastLeagueStepOf } from "~/engine/world-calendar";
import { AppError, type AppErrorCode } from "~/server/app-error";
import {
	gamePlayerState,
	gameTrainingSession,
	player,
} from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { loadSeats, rerankCoaches } from "./coach-ranking";
import { writeAttributeValues } from "./development";
import { loadPlayerStates, sortSquad } from "./lineup";
import { lockGamePosition } from "./load-match";
import type { GamePosition, RoundFinish } from "./match-flow";
import { loadNationalities } from "./nationalities";
import { loadGameSquads } from "./player-attributes";
import type { SeatRow } from "./ranking";
import { leagueStepsOf } from "./training";

// --- pure parts -------------------------------------------------------------------------------

/**
 * League step a session bought at `round` belongs to (the key "one per league step"): the step
 * played there, at a cup position the one after it; null when `country` has no league step left
 * this season.
 */
export function trainingStepOf(round: number, country: string): number | null {
	const step = CALENDAR.upcomingLeagueStep(round);
	return step > lastLeagueStepOf(country) ? null : step;
}

/**
 * League step of the AI sessions of a step write in `country`: the one of the position after it;
 * null when the write covers no league position of the country (a cup or play-off write gives no
 * second session) or it has no league step left.
 */
export function aiTrainingStepOf(
	from: GamePosition,
	next: GamePosition,
	country: string,
): number | null {
	return leagueStepsOf(from, next, country).length === 0
		? null
		: trainingStepOf(next.round, country);
}

/** Seed of a coach's session: the same key for the human and the AI. */
const sessionSeed = (
	gameId: number,
	seasonNo: number,
	leagueStep: number,
	coachId: number,
) => deriveSeed(gameId, STREAM_TRAINING, seasonNo, leagueStep, coachId);

/** An AI coach who will train: his seat with the league tier of his club. */
export type AiTrainer = { coachId: number; clubId: number; tier: number };

/**
 * The AI coaches who want a session for a league step (aiWantsSession on each coach's own stream).
 * `seats` = the employed coaches (loadSeats), `used` = the sessions each coach bought this season
 * (missing = 0); the human and a club outside the season's leagues are skipped.
 */
export function aiTrainers(input: {
	gameId: number;
	seasonNo: number;
	leagueStep: number;
	humanCoachId: number | null;
	seats: Pick<SeatRow, "coach_id" | "club_id" | "points" | "tier">[];
	used: ReadonlyMap<number, number>;
}): AiTrainer[] {
	const { gameId, seasonNo, leagueStep } = input;
	return input.seats.flatMap((s) => {
		if (s.coach_id === input.humanCoachId || s.tier === null) return [];
		const rng = createRng(
			sessionSeed(gameId, seasonNo, leagueStep, s.coach_id),
		);
		const used = input.used.get(s.coach_id) ?? 0;
		return aiWantsSession({ points: Number(s.points), tier: s.tier, used }, rng)
			? [{ coachId: s.coach_id, clubId: s.club_id, tier: s.tier }]
			: [];
	});
}

/** A session as the ledger stores it. */
export type TrainingSession = {
	seasonNo: number;
	leagueStep: number;
	coachId: number;
	clubId: number;
	/** Position of the game when it was paid (before the matches of that position). */
	step: number;
	kind: TrainingChoice["kind"];
	area: TrainingArea;
	playerId: number | null;
	cost: number;
	gains: TrainingGain[];
	injuries: TrainingInjury[];
};

/** The facts the human's purchase depends on, besides the choice itself. */
export type TrainingFacts = {
	/** Offers of a coach window wait for his decision. */
	offersPending: boolean;
	/** A match is live. */
	live: boolean;
	/** League tier of his club; null while he has none. */
	tier: number | null;
	/** Country of that league; null while he has none. */
	country: string | null;
	seasonNo: number;
	round: number;
	points: number;
	/** His latest session; null = none yet. */
	last: { seasonNo: number; leagueStep: number } | null;
	/** Sessions he bought this season, over all his clubs. */
	sessionsUsed: number;
};

/** Why the human cannot buy a session now (the first reason in this order); null = he can. */
export function trainingBlock(f: TrainingFacts): AppErrorCode | null {
	if (f.offersPending) return "offersPending";
	if (f.live) return "matchInProgress";
	if (f.tier === null || f.country === null) return "unemployed";
	const leagueStep = trainingStepOf(f.round, f.country);
	if (leagueStep === null) return "trainingClosed";
	if (sessionsLeft(f.sessionsUsed) === 0) return "trainingLimit";
	if (f.last?.seasonNo === f.seasonNo && f.last.leagueStep === leagueStep) {
		return "trainingUsed";
	}
	return canAfford(f.points, f.tier) ? null : "trainingTooExpensive";
}

/**
 * Why a start may not write what it computed from the world read after `before`, given the guard
 * `now` under the game row lock; null = nothing has changed since.
 */
export function startRefusal(
	before: StartGuard,
	now: StartGuard,
): AppErrorCode | null {
	if (now.live) return "matchInProgress";
	if (now.openRequests > 0) return "transferRequestsPending";
	return now.sessions === before.sessions &&
		now.transfers === before.transfers &&
		now.settled === before.settled
		? null
		: "roundMoved";
}

/** Players each area can train now (the same list for both kinds), in the order of `squad`. */
export function trainableByArea(
	squad: PlayerAttributes[],
	states: TrainingStates,
): Record<TrainingArea, number[]> {
	return Object.fromEntries(
		TRAINING_AREAS.map((area) => [
			area,
			trainees(squad, states, { kind: "team", area }).map((p) => p.playerId),
		]),
	) as Record<TrainingArea, number[]>;
}

/** The values after the gains of the sessions (exact tenths), for the players who improved. */
export function trainedValues(
	squads: PlayerAttributes[],
	sessions: Pick<TrainingSession, "gains">[],
): Pick<PlayerAttributes, "playerId" | "values">[] {
	const gainsOf = new Map<number, TrainingGain[]>();
	for (const g of sessions.flatMap((s) => s.gains)) {
		gainsOf.set(g.playerId, [...(gainsOf.get(g.playerId) ?? []), g]);
	}
	return squads.flatMap((p) => {
		const gains = gainsOf.get(p.playerId);
		if (!gains) return [];
		const values = { ...p.values };
		for (const g of gains) {
			values[g.attribute] =
				(Math.round(values[g.attribute] * 10) + g.tenths) / 10;
		}
		return [{ playerId: p.playerId, values }];
	});
}

/**
 * The gains of the sessions summed per player and attribute (integer tenths, attributes in
 * first-seen order), only for the given players.
 */
export function sumSeasonGains(
	sessions: Pick<TrainingSession, "gains">[],
	playerIds: Set<number>,
): Map<number, { attribute: AttributeId; tenths: number }[]> {
	const out = new Map<number, { attribute: AttributeId; tenths: number }[]>();
	for (const g of sessions.flatMap((s) => s.gains)) {
		if (!playerIds.has(g.playerId)) continue;
		const list = out.get(g.playerId) ?? [];
		const found = list.find((x) => x.attribute === g.attribute);
		if (found) found.tenths += g.tenths;
		else list.push({ attribute: g.attribute, tenths: g.tenths });
		out.set(g.playerId, list);
	}
	return out;
}

/** The training gains of the game's season, per player of the list (one select of the ledger). */
export async function loadSeasonTrainingGains(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
	playerIds: number[],
): Promise<Map<number, { attribute: AttributeId; tenths: number }[]>> {
	if (playerIds.length === 0) return new Map();
	const rows = await db
		.select({ gains: gameTrainingSession.gains })
		.from(gameTrainingSession)
		.where(
			and(
				eq(gameTrainingSession.gameId, gameId),
				eq(gameTrainingSession.seasonNo, seasonNo),
			),
		);
	return sumSeasonGains(rows, new Set(playerIds));
}

/** A session as the screen shows it: with names and gains in attribute points. */
export type TrainingSessionView = {
	seasonNo: number;
	leagueStep: number;
	kind: TrainingChoice["kind"];
	area: TrainingArea;
	/** The trained player of an individual session. */
	player: { playerId: number; name: string } | null;
	cost: number;
	gains: {
		playerId: number;
		name: string;
		attribute: AttributeId;
		gain: number;
	}[];
	/** Injuries with the club matches to miss. */
	injuries: { playerId: number; name: string; matches: number }[];
};

/** Player ids a session mentions. */
const playersOf = (s: TrainingSession): number[] => [
	...new Set([
		...(s.playerId === null ? [] : [s.playerId]),
		...s.gains.map((g) => g.playerId),
		...s.injuries.map((i) => i.playerId),
	]),
];

export function sessionView(
	s: TrainingSession,
	names: Map<number, string>,
): TrainingSessionView {
	const nameOf = (id: number) => names.get(id) ?? `#${id}`;
	return {
		seasonNo: s.seasonNo,
		leagueStep: s.leagueStep,
		kind: s.kind,
		area: s.area,
		player:
			s.playerId === null
				? null
				: { playerId: s.playerId, name: nameOf(s.playerId) },
		cost: s.cost,
		gains: s.gains.map((g) => ({
			playerId: g.playerId,
			name: nameOf(g.playerId),
			attribute: g.attribute,
			gain: g.tenths / 10,
		})),
		injuries: s.injuries.map((i) => ({ ...i, name: nameOf(i.playerId) })),
	};
}

// --- database ---------------------------------------------------------------------------------

const idsOf = (players: PlayerAttributes[]) => players.map((p) => p.playerId);

export type StartGuard = {
	live: boolean;
	/** What the human has done so far: training sessions, transfers and settled requests to leave. */
	sessions: number;
	transfers: number;
	settled: number;
	/** Requests to leave waiting for his decision. */
	openRequests: number;
};

/** What a start compares before and after reading its input (startRefusal). */
export async function loadStartGuard(
	db: DbOrTx,
	gameId: number,
): Promise<StartGuard> {
	const [r] = await db.execute<{
		live: boolean;
		sessions: number;
		transfers: number;
		settled: number;
		open_requests: number;
	}>(
		sql`select exists (
					select 1 from dugout_game_live_match
					where game_id = ${gameId} and status = 'live'
				) as live,
				(select count(*) from dugout_game_training_session t
					join dugout_game_coach h on h.id = t.coach_id and h.is_human
					where t.game_id = ${gameId})::int as sessions,
				(select count(*) from dugout_game_transfer t
					join dugout_game_coach h
						on h.id in (t.buyer_coach_id, t.seller_coach_id) and h.is_human
					where t.game_id = ${gameId})::int as transfers,
				(select count(*) from dugout_game_leave_request
					where game_id = ${gameId} and decision is not null)::int as settled,
				(select count(*) from dugout_game_leave_request
					where game_id = ${gameId} and decision is null)::int as open_requests`,
	);
	return {
		live: r?.live ?? false,
		sessions: Number(r?.sessions ?? 0),
		transfers: Number(r?.transfers ?? 0),
		settled: Number(r?.settled ?? 0),
		openRequests: Number(r?.open_requests ?? 0),
	};
}

type HumanTraining = TrainingFacts & {
	coachId: number;
	clubId: number | null;
	last: TrainingSession | null;
};

/**
 * The human's side of a purchase: position, points, club and its tier, what may block it and his
 * latest session. Null when the game or its human is missing, or his club is in no league of the
 * season (as loadCareer).
 */
async function loadHumanTraining(
	db: DbOrTx,
	gameId: number,
): Promise<HumanTraining | null> {
	const [h] = await db.execute<{
		season_no: number;
		current_round: number;
		coach_id: number;
		club_id: number | null;
		points: number;
		tier: number | null;
		league_api_id: number | null;
		live: boolean;
		offers_pending: boolean;
	}>(
		sql`select g.season_no, g.current_round, h.id as coach_id, h.club_id, h.points,
				(select gc.tier from dugout_game_competition gc
					join dugout_fixture f on f.competition_season_id = gc.competition_season_id
					where gc.game_id = g.id and gc.season_no = g.season_no and gc.stage = 'league'
						and f.home_club_id = h.club_id
					limit 1) as tier,
				(select cs.league_api_id from dugout_game_competition gc
					join dugout_competition_season cs on cs.id = gc.competition_season_id
					join dugout_fixture f on f.competition_season_id = gc.competition_season_id
					where gc.game_id = g.id and gc.season_no = g.season_no and gc.stage = 'league'
						and f.home_club_id = h.club_id
					limit 1) as league_api_id,
				exists (select 1 from dugout_game_live_match l
					where l.game_id = g.id and l.status = 'live') as live,
				exists (select 1 from dugout_game_coach_offer o
					where o.game_id = g.id and o.decided_at is null) as offers_pending
			from dugout_game g
			join dugout_game_coach h on h.game_id = g.id and h.is_human
			where g.id = ${gameId}`,
	);
	if (!h || (h.club_id !== null && h.tier === null)) return null;
	const t = gameTrainingSession;
	const [last] = await db
		.select({
			seasonNo: t.seasonNo,
			leagueStep: t.leagueStep,
			coachId: t.coachId,
			clubId: t.clubId,
			step: t.step,
			kind: t.kind,
			area: t.area,
			playerId: t.playerId,
			cost: t.cost,
			gains: t.gains,
			injuries: t.injuries,
		})
		.from(t)
		.where(sql`${t.gameId} = ${gameId} and ${t.coachId} = ${h.coach_id}`)
		.orderBy(sql`${t.seasonNo} desc, ${t.leagueStep} desc`)
		.limit(1);
	const [{ used } = { used: 0 }] = await db
		.select({ used: count() })
		.from(t)
		.where(
			and(
				eq(t.gameId, gameId),
				eq(t.coachId, h.coach_id),
				eq(t.seasonNo, h.season_no),
			),
		);
	return {
		offersPending: h.offers_pending,
		live: h.live,
		tier: h.tier,
		country:
			h.league_api_id === null ? null : careerLeagueOf(h.league_api_id).country,
		seasonNo: h.season_no,
		round: h.current_round,
		points: Number(h.points),
		coachId: h.coach_id,
		clubId: h.club_id,
		last: last ?? null,
		sessionsUsed: used,
	};
}

/**
 * Stores sessions in set-based statements: the ledger rows (a second session of a coach in a league
 * step violates the primary key and rolls the transaction back), the attributes of the players who
 * improved, and the injuries (the longer of the stored and the new one; the rest of the player's
 * state is left alone, no state = a fresh one), then the points and ranks without moving the rank
 * change of the last step. `squads` holds the trained clubs' players as stored.
 */
async function writeSessions(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	sessions: TrainingSession[],
	squads: PlayerAttributes[],
): Promise<void> {
	if (sessions.length === 0) return;
	await tx
		.insert(gameTrainingSession)
		.values(sessions.map((s) => ({ gameId, ...s })));
	await writeAttributeValues(tx, gameId, trainedValues(squads, sessions));
	const injuries = sessions.flatMap((s) => s.injuries);
	if (injuries.length > 0) {
		await tx
			.insert(gamePlayerState)
			.values(
				injuries.map((i) => ({
					gameId,
					playerId: i.playerId,
					...freshState(),
					injuredFor: i.matches,
				})),
			)
			.onConflictDoUpdate({
				target: [gamePlayerState.gameId, gamePlayerState.playerId],
				set: {
					injuredFor: sql`greatest(${gamePlayerState.injuredFor}, excluded.injured_for)`,
				},
			});
	}
	await rerankCoaches(tx, gameId, seasonNo, { keepPrevRank: true });
}

/**
 * The human buys a session at `at`, the position the caller saw, inside a transaction: every check
 * runs under the game row lock. `gameNotFound`, `roundMoved`, a trainingBlock code, or
 * `badTraining` for an unknown kind or area and when nobody can be trained (a player who is
 * injured, of another club or not of the area). Returns the stored session with names.
 */
export async function payTrainingInTx(
	tx: DbOrTx,
	gameId: number,
	at: GamePosition,
	choice: TrainingChoice,
): Promise<TrainingSessionView> {
	await lockGamePosition(tx, gameId, at);
	const human = await loadHumanTraining(tx, gameId);
	if (!human) throw new AppError("gameNotFound");
	const block = trainingBlock(human);
	if (block !== null) throw new AppError(block);
	const { coachId, clubId, tier, country, seasonNo, round } = human;
	// Excluded by trainingBlock; narrows the types.
	if (clubId === null || tier === null || country === null) {
		throw new AppError("unemployed");
	}
	const leagueStep = trainingStepOf(round, country);
	if (leagueStep === null) throw new AppError("trainingClosed");

	if (
		(choice.kind !== "team" && choice.kind !== "individual") ||
		!TRAINING_AREAS.includes(choice.area)
	) {
		throw new AppError("badTraining");
	}
	const squad = (await loadGameSquads(tx, gameId, clubId)).get(clubId) ?? [];
	const states = await loadPlayerStates(tx, gameId, idsOf(squad));
	if (trainees(squad, states, choice).length === 0) {
		throw new AppError("badTraining");
	}
	const session: TrainingSession = {
		seasonNo,
		leagueStep,
		coachId,
		clubId,
		step: round,
		kind: choice.kind,
		area: choice.area,
		playerId: choice.kind === "individual" ? choice.playerId : null,
		cost: sessionPrice(tier),
		...runSession(
			{ choice, squad, states },
			createRng(sessionSeed(gameId, seasonNo, leagueStep, coachId)),
		),
	};
	await writeSessions(tx, gameId, seasonNo, [session], squad);
	return sessionView(session, new Map(squad.map((p) => [p.playerId, p.name])));
}

/** Sessions bought in the season per coach, over all his clubs; a coach without one is missing. */
async function loadSessionsUsed(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<Map<number, number>> {
	const t = gameTrainingSession;
	const rows = await db
		.select({ coachId: t.coachId, used: count() })
		.from(t)
		.where(and(eq(t.gameId, gameId), eq(t.seasonNo, seasonNo)))
		.groupBy(t.coachId);
	return new Map(rows.map((r) => [r.coachId, r.used]));
}

/**
 * The sessions of the AI coaches in a step write, after its coach points: only of the market
 * countries in which the write covers a league position with a league step left after it (aiTrainingStepOf). Paid
 * at the position the game moves to, i.e. before its matches. Squads and states are read only for the clubs whose
 * coach trains, in one query each. Returns the number of sessions.
 */
export async function runAiTraining(
	tx: DbOrTx,
	gameId: number,
	finish: Pick<RoundFinish, "from" | "next">,
): Promise<number> {
	const { seasonNo } = finish.from;
	const stepOf = (country: string) =>
		aiTrainingStepOf(finish.from, finish.next, country);
	// The same step in every country that has one.
	const leagueStep =
		MARKET_COUNTRIES.map(stepOf).find((s) => s !== null) ?? null;
	if (leagueStep === null) return 0;
	const [human] = await tx.execute<{ id: number }>(
		sql`select id from dugout_game_coach where game_id = ${gameId} and is_human`,
	);
	const seats = await loadSeats(tx, gameId, seasonNo);
	const pointsOf = new Map(seats.map((s) => [s.coach_id, Number(s.points)]));
	const used = await loadSessionsUsed(tx, gameId, seasonNo);
	const trainers = aiTrainers({
		gameId,
		seasonNo,
		leagueStep,
		humanCoachId: human?.id ?? null,
		seats: seats.filter((s) => {
			if (s.league_api_id === null) return false;
			const { country } = careerLeagueOf(s.league_api_id);
			return isMarketCountry(country) && stepOf(country) !== null;
		}),
		used,
	});
	if (trainers.length === 0) return 0;
	const clubIds = trainers.map((t) => t.clubId);
	const squads = await loadGameSquads(tx, gameId, clubIds);
	const players = [...squads.values()].flat();
	const states = await loadPlayerStates(tx, gameId, idsOf(players));
	const sessions = trainers.flatMap((t): TrainingSession[] => {
		const squad = squads.get(t.clubId) ?? [];
		// The same stream as in aiTrainers, from its start: the chance roll passes again.
		const rng = createRng(sessionSeed(gameId, seasonNo, leagueStep, t.coachId));
		const choice = aiChoice(
			{
				points: pointsOf.get(t.coachId) ?? 0,
				tier: t.tier,
				used: used.get(t.coachId) ?? 0,
				squad,
				states,
			},
			rng,
		);
		if (!choice) return [];
		return [
			{
				seasonNo,
				leagueStep,
				coachId: t.coachId,
				clubId: t.clubId,
				step: finish.next.round,
				kind: choice.kind,
				area: choice.area,
				playerId: choice.kind === "individual" ? choice.playerId : null,
				cost: sessionPrice(t.tier),
				...runSession({ choice, squad, states }, rng),
			},
		];
	});
	await writeSessions(tx, gameId, seasonNo, sessions, players);
	return sessions.length;
}

export type TrainingView = {
	/** Position the view was read at; a purchase sends it back. */
	seasonNo: number;
	round: number;
	/** The human's coach points. */
	balance: number;
	/** Price of a session in the league of his club; null while he has no club. */
	price: number | null;
	/** Sessions he may still buy this season, and the most a season allows. */
	sessions: { left: number; max: number };
	/** Why he cannot buy a session now; null = he can. */
	unavailable: AppErrorCode | null;
	/** The squad, injured players included (they are in no area); empty without a club. */
	players: {
		playerId: number;
		name: string;
		nationality: string | null;
		position: PlayerAttributes["position"];
		overall: number;
	}[];
	/** Player ids each area can train now, in the order of `players`. */
	areas: Record<TrainingArea, number[]>;
	/** His latest session of the career, also of an earlier round or season; null = none. */
	session: TrainingSessionView | null;
};

/** The paid training panel of the squad screen; null when there is no such game. */
export async function loadTrainingView(
	db: DbOrTx,
	gameId: number,
): Promise<TrainingView | null> {
	const human = await loadHumanTraining(db, gameId);
	if (!human) return null;
	const { clubId, last } = human;
	const squad =
		clubId === null
			? []
			: sortSquad((await loadGameSquads(db, gameId, clubId)).get(clubId) ?? []);
	const states: TrainingStates =
		clubId === null
			? new Map()
			: await loadPlayerStates(db, gameId, idsOf(squad));
	const ids = last === null ? [] : playersOf(last);
	const names =
		ids.length === 0
			? []
			: await db
					.select({ id: player.id, name: player.name })
					.from(player)
					.where(inArray(player.id, ids));
	const nationalities = await loadNationalities(db, idsOf(squad));
	return {
		seasonNo: human.seasonNo,
		round: human.round,
		balance: human.points,
		price: human.tier === null ? null : sessionPrice(human.tier),
		sessions: {
			left: sessionsLeft(human.sessionsUsed),
			max: PAID_TRAINING.maxSessionsPerSeason,
		},
		unavailable: trainingBlock(human),
		players: squad.map((p) => ({
			playerId: p.playerId,
			name: p.name,
			nationality: nationalities.get(p.playerId) ?? null,
			position: p.position,
			overall: p.overall,
		})),
		areas: trainableByArea(squad, states),
		session:
			last === null
				? null
				: sessionView(last, new Map(names.map((n) => [n.id, n.name]))),
	};
}
