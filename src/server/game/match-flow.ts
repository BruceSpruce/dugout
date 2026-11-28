// Round flow of a game with the user's match played live: pure functions, no DB. A round is a
// step of the world calendar (world-calendar.ts): `startRound` plays every world match of the
// steps up to the user's next match and builds the game_live_match row, `advanceMatch` / `applyChange` compute its next state,
// `matchView` is what the match screen shows, `finishRound` is what the end of the round writes.
// The SQL layer is load-match.ts.

import type { PlayerAttributes } from "~/engine/attributes";
import type { PointsMatch } from "~/engine/coach-points";
import {
	FULL_TIME,
	injuryAutoSubs,
	kickoffRatings,
	LIVE_MODEL,
	type LiveChange,
	type LiveEventKind,
	type LiveSetup,
	type LiveSideView,
	playLive,
	type Side,
	validateChange,
} from "~/engine/live-match";
import {
	type OwnLineup,
	prepareRound,
	type RoundFixture,
	simulateBackgroundStep,
} from "~/engine/live-round";
import type { MatchModel, Ratings } from "~/engine/match";
import type { PlayerState, RedCard } from "~/engine/player-state";
import { createRng } from "~/engine/rng";
import type { FormationId, Role, Style, Tactic } from "~/engine/tactics";
import { nextOwnStep, stepOfRound, WORLD_STEPS } from "~/engine/world-calendar";
import { type AppErrorData, appError } from "~/server/app-error";
import { type ZoneKind, zonesFor } from "./league-zones";
import {
	type LineupInput,
	validateAvailability,
	validateLineup,
} from "./lineup";
import { buildStandings, type StandingRow } from "./standings";

export type FlowFixture = {
	fixtureId: number;
	/** Round of the fixture's own league. */
	round: number;
	homeClubId: number;
	awayClubId: number;
	competitionSeasonId: number;
};

/** A competition of the world for the round flow: its rounds and the version's match model. */
export type FlowCompetition = {
	competitionSeasonId: number;
	/** Last round of its fixtures (world-calendar mapping, yellow-card ban cutoffs). */
	totalRounds: number;
	matchModel: MatchModel;
};

export type StoredBackgroundMatch = {
	fixtureId: number;
	competitionSeasonId: number;
	/** World step the match was played in. */
	step: number;
	homeClubId: number;
	awayClubId: number;
	homeGoals: number;
	awayGoals: number;
	/** Kickoff ratings of both elevens; missing in rows started before the coach points. */
	ratings?: { home: Ratings; away: Ratings };
	/** `playerId` missing in rows written before scorers were stored (= unknown scorer). */
	goals: { minute: number; side: Side; playerId?: number | null }[];
};

/** A goal of a finished round as written to game_goal. */
export type RoundGoal = {
	fixtureId: number;
	/** 1.. within the match: by minute, home before away in the same minute. */
	seq: number;
	minute: number;
	side: Side;
	playerId: number | null;
};

/** Numbers the goals of one match: by minute, home before away in the same minute. */
export function numberGoals(
	fixtureId: number,
	goals: { minute: number; side: Side; playerId?: number | null }[],
): RoundGoal[] {
	return [...goals]
		.sort(
			(a, b) =>
				a.minute - b.minute ||
				(a.side === b.side ? 0 : a.side === "home" ? -1 : 1),
		)
		.map((g, i) => ({
			fixtureId,
			seq: i + 1,
			minute: g.minute,
			side: g.side,
			playerId: g.playerId ?? null,
		}));
}

/**
 * game_live_match.background: every other world match of the steps `fromStep`..row round and the
 * state after them.
 */
export type StoredBackground = {
	matches: StoredBackgroundMatch[];
	/**
	 * State per player of every squad of a club that plays in those steps: background clubs after
	 * their last match, both clubs of the user's match after beforeRound only (the live outcome
	 * overrides those who played).
	 */
	states: { playerId: number; state: PlayerState }[];
	/** First world step the row plays (the game's step at start). */
	fromStep: number;
	/** Match model of every competition at the row's start; missing in rows started before the coach points. */
	models?: Record<number, MatchModel>;
};

export type LiveStatus = "live" | "finished";

export type LiveMatchRow = {
	gameId: number;
	fixtureId: number;
	/** Season of the game the row was started in. */
	seasonNo: number;
	/** World step of the user's match (1..WORLD_STEPS). */
	round: number;
	seed: number;
	setup: LiveSetup;
	background: StoredBackground;
	changes: LiveChange[];
	minute: number;
	status: LiveStatus;
};

/**
 * A live row read without `background.states` (the whole world, ~5000 entries): what the clock,
 * changes, exit and the view need. Only finish (claimFinish) reads the states.
 */
export type LiveRowLite = Omit<LiveMatchRow, "background"> & {
	background: Omit<StoredBackground, "states">;
};

export type FlowResult<T> =
	| ({ ok: true } & T)
	| { ok: false; error: AppErrorData };

const fail = (
	code: AppErrorData["code"],
	params?: AppErrorData["params"],
): { ok: false; error: AppErrorData } => ({
	ok: false,
	error: appError(code, params),
});

// --- start ------------------------------------------------------------------------------------

export type StartInput = {
	gameId: number;
	clubId: number;
	/** Current season of the game. */
	seasonNo: number;
	/** World step of the game (dugout_game.current_round, 1..WORLD_STEPS). */
	step: number;
	/** Competition season of the user's league. */
	ownCompetitionSeasonId: number;
	/** Every competition of the world (fixtures of other competitions are ignored). */
	competitions: FlowCompetition[];
	/** Fixtures of the world season (or only of the steps to play). */
	fixtures: FlowFixture[];
	/** Squad per club (base attributes), one club per player (worldSquads). */
	squads: Map<number, PlayerAttributes[]>;
	/** Stored player state of the game; missing = freshState. */
	states: Map<number, PlayerState>;
	/** Saved lineup of the game; null = AI proposal from available players. */
	lineup: LineupInput | null;
	/** Status of the existing game_live_match row, null when none. */
	existing: LiveStatus | null;
	/** Seed of the round (background matches, live seed). */
	seed: number;
	/** Coach tactic per AI club id; missing = DEFAULT_TACTIC. */
	tactics?: Map<number, Tactic>;
};

type EngineFixture = FlowFixture & RoundFixture;

/**
 * Prepares the round: from the game's step `s` to `t`, the next step with a match of the user's
 * league (nextOwnStep), every world match of steps s..t-1 is played in the background step by
 * step (simulateBackgroundStep, states carried over), then step t with the user's match
 * (prepareRound: saved lineup or AI from available players, the rival as AI). Each match plays its
 * league's round, match model and rounds. Stores the matches of all steps and the state after them
 * of every squad player of the clubs that played. Errors are codes (AppErrorData).
 */
export function startRound(
	input: StartInput,
): FlowResult<{ row: LiveMatchRow }> {
	if (input.existing === "live") return fail("matchInProgress");
	const competitions = new Map(
		input.competitions.map((c) => [c.competitionSeasonId, c]),
	);
	const ownCompetition = competitions.get(input.ownCompetitionSeasonId);
	if (
		!ownCompetition ||
		!Number.isInteger(input.step) ||
		input.step < 1 ||
		input.step > WORLD_STEPS
	) {
		return fail("noOwnFixture");
	}
	const lastStep = nextOwnStep(input.step, ownCompetition.totalRounds);
	const byStep = new Map<number, EngineFixture[]>();
	for (const f of input.fixtures) {
		const c = competitions.get(f.competitionSeasonId);
		if (!c || f.round < 1 || f.round > c.totalRounds) continue;
		const step = stepOfRound(f.round, c.totalRounds);
		if (step < input.step || step > lastStep) continue;
		const list = byStep.get(step) ?? [];
		list.push({ ...f, model: c.matchModel, totalRounds: c.totalRounds });
		byStep.set(step, list);
	}
	for (const list of byStep.values()) {
		list.sort((a, b) => a.fixtureId - b.fixtureId);
	}
	const ownStep = byStep.get(lastStep) ?? [];
	const own = ownStep.find(
		(f) =>
			f.competitionSeasonId === input.ownCompetitionSeasonId &&
			(f.homeClubId === input.clubId || f.awayClubId === input.clubId),
	);
	if (!own) return fail("noOwnFixture");

	const squad = input.squads.get(input.clubId) ?? [];
	let ownLineup: OwnLineup | null = null;
	if (input.lineup) {
		const checked = validateLineup(
			input.lineup,
			new Set(squad.map((p) => p.playerId)),
		);
		if (!checked.ok) {
			return fail("savedLineupInvalid", { reason: checked.error });
		}
		const available = validateAvailability(input.lineup, squad, input.states);
		if (!available.ok) return available;
		ownLineup = {
			tactic: {
				formation: input.lineup.formation as FormationId,
				style: input.lineup.style as Style,
			},
			eleven: input.lineup.starters,
			bench: input.lineup.bench,
		};
	}

	const rng = createRng(input.seed);
	const model = { ...LIVE_MODEL, match: ownCompetition.matchModel };
	const options = {
		tactics: input.tactics,
		totalRounds: ownCompetition.totalRounds,
	};
	const matches: StoredBackgroundMatch[] = [];
	const stored = (
		step: number,
		b: {
			fixture: EngineFixture;
			homeGoals: number;
			awayGoals: number;
			ratings: { home: Ratings; away: Ratings };
			goals: StoredBackgroundMatch["goals"];
		},
	): StoredBackgroundMatch => ({
		fixtureId: b.fixture.fixtureId,
		competitionSeasonId: b.fixture.competitionSeasonId,
		step,
		homeClubId: b.fixture.homeClubId,
		awayClubId: b.fixture.awayClubId,
		homeGoals: b.homeGoals,
		awayGoals: b.awayGoals,
		ratings: b.ratings,
		goals: b.goals,
	});
	let states = input.states;
	for (let step = input.step; step < lastStep; step++) {
		const played = simulateBackgroundStep(
			input.squads,
			states,
			byStep.get(step) ?? [],
			rng,
			model,
			options,
		);
		states = played.states;
		for (const m of played.matches) matches.push(stored(step, m));
	}
	const prepared = prepareRound(
		input.squads,
		states,
		ownStep,
		input.clubId,
		ownLineup,
		rng,
		model,
		options,
	);
	for (const m of prepared.background) matches.push(stored(lastStep, m));

	const playedClubs = new Set<number>();
	for (const list of byStep.values()) {
		for (const f of list) {
			playedClubs.add(f.homeClubId);
			playedClubs.add(f.awayClubId);
		}
	}
	const finalStates: StoredBackground["states"] = [];
	for (const clubId of playedClubs) {
		for (const p of input.squads.get(clubId) ?? []) {
			const state = prepared.states.get(p.playerId);
			if (state) finalStates.push({ playerId: p.playerId, state });
		}
	}

	return {
		ok: true,
		row: {
			gameId: input.gameId,
			fixtureId: own.fixtureId,
			seasonNo: input.seasonNo,
			round: lastStep,
			seed: prepared.seed,
			setup: { ...prepared.setup, matchModel: ownCompetition.matchModel },
			background: {
				matches,
				states: finalStates,
				fromStep: input.step,
				models: Object.fromEntries(
					input.competitions.map((c) => [c.competitionSeasonId, c.matchModel]),
				),
			},
			changes: [],
			minute: 0,
			status: "live",
		},
	};
}

// --- advance / change -------------------------------------------------------------------------

/**
 * Moves the match clock forward only (an earlier minute keeps the current one), max 90, and
 * appends explicit AI substitutions for the user's injured players left unreplaced (F5/F12).
 */
export function advanceMatch(
	row: Pick<LiveMatchRow, "setup" | "seed" | "changes" | "minute" | "status">,
	toMinute: number,
): FlowResult<{ minute: number; changes: LiveChange[] }> {
	if (row.status !== "live") return fail("matchNotLive");
	const minute = Math.min(
		FULL_TIME,
		Math.max(row.minute, Math.floor(toMinute)),
	);
	const changes = injuryAutoSubs(row.setup, row.seed, row.changes, minute);
	return { ok: true, minute, changes };
}

export type PlayerChange =
	| { kind: "sub"; out: number; in: number }
	| { kind: "tactic"; formation: FormationId; style: Style };

/** The user's change at the current server minute (F6), validated by the engine. */
export function applyChange(
	row: Pick<LiveMatchRow, "setup" | "seed" | "changes" | "minute" | "status">,
	change: PlayerChange,
): FlowResult<{ changes: LiveChange[] }> {
	if (row.status !== "live") return fail("matchNotLive");
	const full: LiveChange =
		change.kind === "sub"
			? {
					minute: row.minute,
					by: "player",
					kind: "sub",
					out: change.out,
					in: change.in,
				}
			: {
					minute: row.minute,
					by: "player",
					kind: "tactic",
					formation: change.formation,
					style: change.style,
				};
	const checked = validateChange(row.setup, row.seed, row.changes, full);
	if (!checked.ok) return checked;
	return { ok: true, changes: [...row.changes, full] };
}

// --- exit / abandon ---------------------------------------------------------------------------

/** Minute of the AI takeover of the user's side, null when the user kept coaching. */
export function aiTakeover(changes: LiveChange[]): number | null {
	const t = changes.find((c) => c.kind === "takeover");
	return t ? t.minute : null;
}

/**
 * The user leaves the match: the AI takes over at the current minute and the clock goes to 90.
 * The takeover is appended before the advance, so the AI fills injury vacancies from that minute.
 * At minute 90 nothing is appended (there is nothing left to coach).
 */
export function exitMatch(
	row: Pick<LiveMatchRow, "setup" | "seed" | "changes" | "minute" | "status">,
): FlowResult<{ minute: typeof FULL_TIME; changes: LiveChange[] }> {
	if (row.status !== "live") return fail("matchNotLive");
	const changes: LiveChange[] =
		row.minute < FULL_TIME && aiTakeover(row.changes) === null
			? [...row.changes, { minute: row.minute, by: "ai", kind: "takeover" }]
			: row.changes;
	const next = advanceMatch({ ...row, changes }, FULL_TIME);
	if (!next.ok) return next;
	return { ok: true, minute: FULL_TIME, changes: next.changes };
}

/** A live match untouched for this long is played out by the AI. */
export const ABANDON_AFTER_MINUTES = 30;

/** True when the live row was last updated at least ABANDON_AFTER_MINUTES before `now`. */
export function isAbandoned(updatedAt: Date, now: Date): boolean {
	return now.getTime() - updatedAt.getTime() >= ABANDON_AFTER_MINUTES * 60_000;
}

// --- view -------------------------------------------------------------------------------------

export type ClubName = { clubId: number; name: string };

/** A club of the season with its crest data (live table). */
export type SeasonClub = ClubName & {
	code?: string | null;
	logoUrl?: string | null;
};

/** A game result of an earlier round (game_result joined with its fixture). */
export type PlayedResult = {
	fixtureId: number;
	homeClubId: number;
	awayClubId: number;
	homeGoals: number;
	awayGoals: number;
};

export type MatchViewEvent = {
	minute: number;
	side: Side | null;
	kind: LiveEventKind;
	playerId: number | null;
	playerName: string | null;
	inPlayerId?: number;
	inPlayerName?: string;
	by?: "player" | "ai";
	formation?: FormationId;
	style?: Style;
};

export type MatchViewPlayer = {
	playerId: number;
	name: string;
	position: PlayerAttributes["position"];
	/** Pre-match overall (effectiveOverall), one decimal. */
	overall: number;
	/** Pre-match fitness 0-100. */
	fitness: number;
};

export type MatchViewSide = {
	clubId: number;
	name: string;
	tactic: Tactic;
	subsLeft: number;
	/** Slots in formation order; value = current value on the pitch (fatigue applied). */
	slots: {
		role: Role;
		player: MatchViewPlayer | null;
		value: number;
		/** Current value / pre-match overall, 0-100 (in-match condition). */
		condition: number | null;
	}[];
	/** Bench players still able to come on. */
	bench: MatchViewPlayer[];
	/** Injured players whose slot is still empty. */
	vacancies: number[];
	lambda: number;
};

export type MatchView = {
	gameId: number;
	round: number;
	fixtureId: number;
	minute: number;
	status: LiveStatus;
	finished: boolean;
	userSide: Side | null;
	score: { home: number; away: number };
	home: MatchViewSide;
	away: MatchViewSide;
	/** Newest first. */
	events: MatchViewEvent[];
	/** Other matches of the round with the score at the current minute. */
	others: {
		fixtureId: number;
		home: ClubName;
		away: ClubName;
		homeGoals: number;
		awayGoals: number;
		/** Goals up to the current minute, oldest first. */
		goals: { minute: number; side: Side }[];
	}[];
	/** Live table: earlier rounds plus the current scores of this round. */
	table: StandingRow[];
	/** Zone per table position (index 0 = position 1). */
	zones: (ZoneKind | null)[];
};

const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * The match screen at the row's minute: pure replay, no side effects. "Other matches" and the live
 * table hold only the matches of the row's step in the user's league (`competitionSeasonId`; null
 * = every competition of that step).
 */
export function matchView(
	row: LiveRowLite,
	clubs: SeasonClub[],
	results: PlayedResult[],
	leagueApiId: number | null = null,
	competitionSeasonId: number | null = null,
): MatchView {
	const names = new Map(clubs.map((c) => [c.clubId, c.name]));
	const club = (clubId: number): ClubName => ({
		clubId,
		name: names.get(clubId) ?? `#${clubId}`,
	});
	const live = playLive(row.setup, row.seed, row.changes, row.minute);

	const players = new Map<number, PlayerAttributes>();
	for (const team of [row.setup.home, row.setup.away]) {
		for (const p of [...team.eleven, ...team.bench]) {
			if (p) players.set(p.playerId, p);
		}
	}
	const viewPlayer = (id: number): MatchViewPlayer | null => {
		const p = players.get(id);
		if (!p) return null;
		return {
			playerId: id,
			name: p.name,
			position: p.position,
			overall: round1(p.overall),
			fitness: round1(row.setup.states[id]?.fitness ?? 100),
		};
	};
	const nameOf = (id: number | null | undefined) =>
		id === null || id === undefined
			? null
			: (players.get(id)?.name ?? `#${id}`);

	const side = (s: Side): MatchViewSide => {
		const team = row.setup[s];
		const v: LiveSideView = live.sides[s];
		return {
			...club(team.clubId),
			tactic: v.tactic,
			subsLeft: v.subsLeft,
			slots: v.slots.map((slot) => {
				const player =
					slot.playerId === null ? null : viewPlayer(slot.playerId);
				const base = player ? players.get(player.playerId)?.overall : undefined;
				return {
					role: slot.role,
					player,
					value: round1(slot.value),
					condition:
						base && base > 0
							? Math.round(Math.min(100, (100 * slot.value) / base))
							: null,
				};
			}),
			bench: v.bench.flatMap((id) => {
				const p = viewPlayer(id);
				return p ? [p] : [];
			}),
			vacancies: v.vacancies,
			lambda: Math.round(v.lambda * 100) / 100,
		};
	};

	const ownStep = row.background.matches.filter(
		(m) =>
			m.step === row.round &&
			(competitionSeasonId === null ||
				m.competitionSeasonId === competitionSeasonId),
	);
	const others = ownStep.map((m) => {
		const goals = m.goals.filter((g) => g.minute <= live.minute);
		return {
			fixtureId: m.fixtureId,
			home: club(m.homeClubId),
			away: club(m.awayClubId),
			homeGoals: goals.filter((g) => g.side === "home").length,
			awayGoals: goals.filter((g) => g.side === "away").length,
			goals,
		};
	});

	const roundFixtures = new Set([
		row.fixtureId,
		...ownStep.map((m) => m.fixtureId),
	]);
	const current: PlayedResult[] = [
		...others.map((o) => ({
			fixtureId: o.fixtureId,
			homeClubId: o.home.clubId,
			awayClubId: o.away.clubId,
			homeGoals: o.homeGoals,
			awayGoals: o.awayGoals,
		})),
		{
			fixtureId: row.fixtureId,
			homeClubId: row.setup.home.clubId,
			awayClubId: row.setup.away.clubId,
			homeGoals: live.score.home,
			awayGoals: live.score.away,
		},
	];
	const played = [
		...results.filter((r) => !roundFixtures.has(r.fixtureId)),
		...current,
	];
	const table = buildStandings({
		clubs: clubs.map((c) => ({
			clubId: c.clubId,
			name: c.name,
			code: c.code ?? null,
			logoUrl: c.logoUrl ?? null,
		})),
		// Round order does not matter here: the live table shows no form.
		fixtures: played.map((r) => ({ ...r, round: 0 })),
		results: played,
		goals: [],
	}).table.all;

	return {
		gameId: row.gameId,
		round: row.round,
		fixtureId: row.fixtureId,
		minute: live.minute,
		status: row.status,
		finished: live.finished,
		userSide: row.setup.userSide,
		score: live.score,
		home: side("home"),
		away: side("away"),
		events: live.events
			.map((e) => ({
				minute: e.minute,
				side: e.side,
				kind: e.kind,
				playerId: e.playerId,
				playerName: nameOf(e.playerId),
				...(e.inPlayerId !== undefined
					? {
							inPlayerId: e.inPlayerId,
							inPlayerName: nameOf(e.inPlayerId) ?? `#${e.inPlayerId}`,
						}
					: {}),
				...(e.by ? { by: e.by } : {}),
				...(e.formation ? { formation: e.formation } : {}),
				...(e.style ? { style: e.style } : {}),
			}))
			.reverse(),
		others,
		table,
		zones: leagueApiId === null ? [] : zonesFor(leagueApiId, clubs.length),
	};
}

// --- finish -----------------------------------------------------------------------------------

/** A point of the game: world step `round` of season `seasonNo`. */
export type GamePosition = { seasonNo: number; round: number };

export type NextPosition = GamePosition & {
	/** The finished round was the last of its season; the next one opens a new season. */
	seasonEnded: boolean;
};

/** Where the game goes after step `at`: the next step, or step 1 of the next season. */
export function nextPosition(
	at: GamePosition,
	totalSteps: number = WORLD_STEPS,
): NextPosition {
	return at.round >= totalSteps
		? { seasonNo: at.seasonNo + 1, round: 1, seasonEnded: true }
		: { seasonNo: at.seasonNo, round: at.round + 1, seasonEnded: false };
}

/** A match of a finished round as the coach points read it. */
export type FinishedMatch = Omit<
	PointsMatch,
	"competitionSeasonId" | "playoff"
> & {
	/** Null for the user's match: the row does not store it (it is the home club's competition). */
	competitionSeasonId: number | null;
};

export type RoundFinish = {
	/** Every match of the row's steps, the user's first. */
	results: { fixtureId: number; homeGoals: number; awayGoals: number }[];
	/** The same matches with clubs, step and kickoff ratings (the user's from his setup). */
	matches: FinishedMatch[];
	/** `background.models` of the row; missing in rows started before the coach points. */
	models?: StoredBackground["models"];
	/** Match model of the user's league (`setup.matchModel`); missing in older rows. */
	ownModel?: MatchModel;
	/** Goals of every match of the row's steps (as many per match as its result). */
	goals: RoundGoal[];
	/** State of every squad player of the clubs that played (live outcome over the background state). */
	states: { playerId: number; state: PlayerState }[];
	/** Per player of the user's match who played: cards and injury (for logs/tests). */
	played: {
		playerId: number;
		minutes: number;
		yellow: boolean;
		red: RedCard;
		injured: number;
	}[];
	/** The game's step when the row started (the guard of the game update). */
	from: GamePosition;
	/** Where the game moves. */
	next: NextPosition;
};

/** The user's match of a live row with `score`, as the coach points read it. */
function ownMatch(
	row: Pick<LiveMatchRow, "fixtureId" | "round" | "setup">,
	score: { home: number; away: number },
): FinishedMatch {
	return {
		fixtureId: row.fixtureId,
		competitionSeasonId: null,
		step: row.round,
		homeClubId: row.setup.home.clubId,
		awayClubId: row.setup.away.clubId,
		homeGoals: score.home,
		awayGoals: score.away,
		ratings: kickoffRatings(row.setup),
	};
}

/**
 * The part of a RoundFinish the coach points need, for the user's match alone: what the points
 * preview of the match screen computes from. finishRound builds the same match and models.
 */
export function previewFinish(
	row: LiveRowLite,
	score: { home: number; away: number },
): Pick<RoundFinish, "matches" | "models" | "ownModel"> {
	return {
		matches: [ownMatch(row, score)],
		models: row.background.models,
		ownModel: row.setup.matchModel,
	};
}

/**
 * What the end of the round writes; only at minute 90: every match of the row's steps, the states
 * and the move from the row's first step to the step after the user's match (after step
 * `totalSteps` = WORLD_STEPS, step 1 of the next season).
 */
export function finishRound(
	row: LiveMatchRow,
	totalSteps: number = WORLD_STEPS,
): FlowResult<RoundFinish> {
	if (row.minute < FULL_TIME) return fail("matchStillRunning");
	const live = playLive(row.setup, row.seed, row.changes, FULL_TIME);
	const outcome = live.outcome;
	if (!outcome) return fail("matchStillRunning");

	const states = new Map(
		row.background.states.map((s) => [s.playerId, s.state]),
	);
	for (const p of outcome.players) states.set(p.playerId, p.state);

	return {
		ok: true,
		results: [
			{
				fixtureId: row.fixtureId,
				homeGoals: live.score.home,
				awayGoals: live.score.away,
			},
			...row.background.matches.map((m) => ({
				fixtureId: m.fixtureId,
				homeGoals: m.homeGoals,
				awayGoals: m.awayGoals,
			})),
		],
		matches: [
			ownMatch(row, live.score),
			...row.background.matches.map(({ goals: _goals, ...m }) => m),
		],
		models: row.background.models,
		ownModel: row.setup.matchModel,
		goals: [
			...numberGoals(
				row.fixtureId,
				live.events.flatMap((e) =>
					e.kind === "goal" && e.side
						? [{ minute: e.minute, side: e.side, playerId: e.playerId }]
						: [],
				),
			),
			...row.background.matches.flatMap((m) =>
				numberGoals(m.fixtureId, m.goals),
			),
		],
		states: [...states].map(([playerId, state]) => ({ playerId, state })),
		played: outcome.players.map((p) => ({
			playerId: p.playerId,
			minutes: p.minutes,
			yellow: p.yellow,
			red: p.red,
			injured: p.injured,
		})),
		from: {
			seasonNo: row.seasonNo,
			round: row.background.fromStep,
		},
		next: nextPosition(
			{ seasonNo: row.seasonNo, round: row.round },
			totalSteps,
		),
	};
}
