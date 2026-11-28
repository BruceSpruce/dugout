// DB layer for the round flow: thin SQL, the logic lives in match-flow.ts.

import { and, eq, sql } from "drizzle-orm";

import type { PlayerAttributes } from "~/engine/attributes";
import { computeTierAttributes } from "~/engine/tier-strength";
import type { Db } from "~/import/api-football/load";
import { AppError } from "~/server/app-error";
import {
	gameGoal,
	gameLineup,
	gameLiveMatch,
	gamePlayerState,
	gameResult,
} from "~/server/db/schema";
import { loadAttributesInput } from "~/server/engine-input/attributes-input";
import { loadGameCoachTactics } from "~/server/engine-input/coaches";
import { loadSeasonMatchModel } from "~/server/engine-input/competition-season";
import { loadPlayerStates } from "./lineup";
import {
	type DbOrTx,
	loadCareer,
	loadSquadSources,
	loadTotalRounds,
	loadWorldClubOf,
} from "./load-career";
import { loadSeasonClubs } from "./load-round-screen";
import type {
	FlowCompetition,
	FlowFixture,
	LiveMatchRow,
	LiveRowLite,
	LiveStatus,
	PlayedResult,
	RoundFinish,
	SeasonClub,
	StartInput,
} from "./match-flow";

export type { DbOrTx } from "./load-career";

const asRow = (r: typeof gameLiveMatch.$inferSelect): LiveMatchRow => ({
	gameId: r.gameId,
	fixtureId: r.fixtureId,
	seasonNo: r.seasonNo,
	round: r.round,
	seed: r.seed,
	setup: r.setup,
	background: r.background,
	changes: r.changes,
	minute: r.minute,
	status: r.status as LiveStatus,
});

/**
 * Columns of a live row without `background.states` (jsonb minus the key, cut in Postgres): the
 * clock, changes, exit and the view run on every tick and do not need the world's states.
 */
const liteColumns = {
	gameId: gameLiveMatch.gameId,
	fixtureId: gameLiveMatch.fixtureId,
	seasonNo: gameLiveMatch.seasonNo,
	round: gameLiveMatch.round,
	seed: gameLiveMatch.seed,
	setup: gameLiveMatch.setup,
	background: sql<
		LiveRowLite["background"]
	>`${gameLiveMatch.background} - 'states'`,
	changes: gameLiveMatch.changes,
	minute: gameLiveMatch.minute,
	status: gameLiveMatch.status,
};

type LiteSelect = {
	[K in keyof typeof liteColumns]: K extends "background"
		? LiveRowLite["background"]
		: (typeof gameLiveMatch.$inferSelect)[K];
};

const asLite = (r: LiteSelect): LiveRowLite => ({
	...r,
	status: r.status as LiveStatus,
});

export async function loadLiveRow(
	db: Db,
	gameId: number,
): Promise<LiveRowLite | null> {
	const [r] = await db
		.select(liteColumns)
		.from(gameLiveMatch)
		.where(eq(gameLiveMatch.gameId, gameId));
	return r ? asLite(r) : null;
}

/** Live row (without states) locked for update (inside a transaction), only when status = live. */
export async function lockLiveRow(
	db: DbOrTx,
	gameId: number,
): Promise<LiveRowLite | null> {
	const [r] = await db
		.select(liteColumns)
		.from(gameLiveMatch)
		.where(
			and(eq(gameLiveMatch.gameId, gameId), eq(gameLiveMatch.status, "live")),
		)
		.for("update");
	return r ? asLite(r) : null;
}

/**
 * Like lockLiveRow, plus the row's updated_at and the database clock (now(), the transaction
 * start), so the abandon rule does not depend on the app server's clock.
 */
export async function lockLiveRowAged(
	db: DbOrTx,
	gameId: number,
): Promise<{ row: LiveRowLite; updatedAt: Date; dbNow: Date } | null> {
	const [r] = await db
		.select({
			...liteColumns,
			updatedAt: gameLiveMatch.updatedAt,
			dbNow: sql<string | Date>`now()`,
		})
		.from(gameLiveMatch)
		.where(
			and(eq(gameLiveMatch.gameId, gameId), eq(gameLiveMatch.status, "live")),
		)
		.for("update");
	if (!r) return null;
	const { updatedAt, dbNow, ...row } = r;
	return { row: asLite(row), updatedAt, dbNow: new Date(dbNow) };
}

/**
 * Everything startRound needs except the seed, for the whole world of the game's season: per
 * league its fixtures, rounds and match model; the squads with attributes from the squad sources
 * of season 1 (computed per competition season from its full stats pool), each player in one club
 * (loadWorldClubOf); the coaching seats' tactics and the game's player states. Null when the game
 * is missing; throws AppError `worldNotLoaded` (params.leagues: comma-separated league api ids)
 * when a league of the season has no fixtures.
 */
export async function loadStartInput(
	db: Db,
	gameId: number,
): Promise<Omit<StartInput, "seed"> | null> {
	const career = await loadCareer(db, gameId);
	if (!career) return null;
	const { human } = career;
	const sources = await loadSquadSources(db, gameId);
	const clubOf = await loadWorldClubOf(db, sources);
	const squads = new Map<number, PlayerAttributes[]>();
	for (const s of sources) {
		const attrs = await loadAttributesInput(db, s.competitionSeasonId);
		if (!attrs) {
			// game_competition references the row, so it cannot be missing.
			throw new Error(
				`load-match: no competition season ${s.competitionSeasonId}`,
			);
		}
		for (const p of computeTierAttributes(attrs.players, s.tier)) {
			if (clubOf.get(p.playerId) !== p.clubId) continue;
			const list = squads.get(p.clubId);
			if (list) list.push(p);
			else squads.set(p.clubId, [p]);
		}
	}
	const competitions: FlowCompetition[] = [];
	const missing: number[] = [];
	for (const c of career.competitions) {
		const totalRounds = await loadTotalRounds(db, c.competitionSeasonId);
		if (totalRounds === null) {
			missing.push(c.leagueApiId);
			continue;
		}
		competitions.push({
			competitionSeasonId: c.competitionSeasonId,
			totalRounds,
			matchModel: await loadSeasonMatchModel(db, c.competitionSeasonId),
		});
	}
	if (missing.length > 0) {
		throw new AppError("worldNotLoaded", { leagues: missing.join(",") });
	}
	const ids = career.competitions.map((c) => c.competitionSeasonId);
	const fixtureRows = await db.execute<{
		id: number;
		round: number;
		home_club_id: number;
		away_club_id: number;
		competition_season_id: number;
	}>(
		sql`select id, round, home_club_id, away_club_id, competition_season_id from dugout_fixture
			where competition_season_id in (${sql.join(
				ids.map((id) => sql`${id}`),
				sql`, `,
			)})`,
	);
	const fixtures: FlowFixture[] = fixtureRows.map((f) => ({
		fixtureId: f.id,
		round: f.round,
		homeClubId: f.home_club_id,
		awayClubId: f.away_club_id,
		competitionSeasonId: f.competition_season_id,
	}));
	const [saved] = await db
		.select({
			formation: gameLineup.formation,
			style: gameLineup.style,
			starters: gameLineup.starters,
			bench: gameLineup.bench,
		})
		.from(gameLineup)
		.where(eq(gameLineup.gameId, gameId));
	const [existing] = await db
		.select({ status: gameLiveMatch.status })
		.from(gameLiveMatch)
		.where(eq(gameLiveMatch.gameId, gameId));
	return {
		gameId,
		clubId: human.clubId,
		seasonNo: career.seasonNo,
		step: career.step,
		ownCompetitionSeasonId: human.competitionSeasonId,
		competitions,
		fixtures,
		squads,
		states: await loadPlayerStates(db, gameId),
		lineup: saved ?? null,
		existing: (existing?.status as LiveStatus | undefined) ?? null,
		tactics: await loadGameCoachTactics(db, gameId),
	};
}

/**
 * Writes a new live row, overwriting only a finished one. False when a live match already
 * exists (also under a concurrent start).
 */
export async function insertLiveRow(
	db: Db,
	row: LiveMatchRow,
): Promise<boolean> {
	const values = {
		fixtureId: row.fixtureId,
		seasonNo: row.seasonNo,
		round: row.round,
		seed: row.seed,
		setup: row.setup,
		background: row.background,
		changes: row.changes,
		minute: row.minute,
		status: row.status,
	};
	const written = await db
		.insert(gameLiveMatch)
		.values({ gameId: row.gameId, ...values })
		.onConflictDoUpdate({
			target: gameLiveMatch.gameId,
			set: { ...values, updatedAt: sql`now()` },
			// Only a finished row of an earlier (season_no, round): a start that read a stale
			// position (concurrent finish) must not replay the round that was just written.
			setWhere: and(
				eq(gameLiveMatch.status, "finished"),
				sql`(${gameLiveMatch.seasonNo}, ${gameLiveMatch.round}) < (excluded.season_no, excluded.round)`,
			),
		})
		.returning({ gameId: gameLiveMatch.gameId });
	return written.length > 0;
}

export async function updateLiveProgress(
	db: DbOrTx,
	gameId: number,
	values: { minute?: number; changes?: LiveMatchRow["changes"] },
): Promise<void> {
	await db
		.update(gameLiveMatch)
		.set({ ...values, updatedAt: sql`now()` })
		.where(
			and(eq(gameLiveMatch.gameId, gameId), eq(gameLiveMatch.status, "live")),
		);
}

/** Clubs of the human's league and the game's results of the current season (for the live table). */
export async function loadViewContext(
	db: Db,
	gameId: number,
): Promise<{
	clubs: SeasonClub[];
	results: PlayedResult[];
	leagueApiId: number;
	competitionSeasonId: number;
} | null> {
	const career = await loadCareer(db, gameId);
	if (!career) return null;
	const clubs = await loadSeasonClubs(db, career.human.competitionSeasonId);
	const rows = await db.execute<{
		fixture_id: number;
		home_club_id: number;
		away_club_id: number;
		home_goals: number;
		away_goals: number;
	}>(
		sql`select r.fixture_id, f.home_club_id, f.away_club_id, r.home_goals, r.away_goals
			from dugout_game_result r join dugout_fixture f on f.id = r.fixture_id
			where r.game_id = ${gameId} and r.season_no = ${career.seasonNo}
				and f.competition_season_id = ${career.human.competitionSeasonId}`,
	);
	return {
		clubs,
		leagueApiId: career.human.leagueApiId,
		competitionSeasonId: career.human.competitionSeasonId,
		results: rows.map((r) => ({
			fixtureId: r.fixture_id,
			homeClubId: r.home_club_id,
			awayClubId: r.away_club_id,
			homeGoals: r.home_goals,
			awayGoals: r.away_goals,
		})),
	};
}

/**
 * Atomic takeover of the end of the round (plan-review F2): flips a live row at minute 90 to
 * finished and returns it; null when there is none (not live, not at 90, already finished).
 */
export async function claimFinish(
	db: DbOrTx,
	gameId: number,
): Promise<LiveMatchRow | null> {
	const [r] = await db
		.update(gameLiveMatch)
		.set({ status: "finished", updatedAt: sql`now()` })
		.where(
			and(
				eq(gameLiveMatch.gameId, gameId),
				eq(gameLiveMatch.status, "live"),
				eq(gameLiveMatch.minute, 90),
			),
		)
		.returning();
	return r ? asRow(r) : null;
}

const STATE_CHUNK = 1000;

/**
 * Writes the round: results and goals of every world match of the row's steps in
 * `finish.from.seasonNo` (on conflict do nothing), player states of the whole world (upsert in
 * chunks), after the last world step fitness 100 and yellow cards 0 for every player state of the
 * game and the world copied to the next season, then moves the game to `finish.next` guarded by
 * `finish.from` (the step the row started at).
 */
export async function writeRoundFinish(
	db: DbOrTx,
	gameId: number,
	finish: RoundFinish,
): Promise<void> {
	if (finish.results.length > 0) {
		await db
			.insert(gameResult)
			.values(
				finish.results.map((r) => ({
					gameId,
					seasonNo: finish.from.seasonNo,
					...r,
				})),
			)
			.onConflictDoNothing({
				target: [gameResult.gameId, gameResult.seasonNo, gameResult.fixtureId],
			});
	}
	// Same transaction as the results; a repeated finish does not duplicate goals.
	if (finish.goals.length > 0) {
		await db
			.insert(gameGoal)
			.values(
				finish.goals.map((g) => ({
					gameId,
					seasonNo: finish.from.seasonNo,
					...g,
				})),
			)
			.onConflictDoNothing({
				target: [
					gameGoal.gameId,
					gameGoal.seasonNo,
					gameGoal.fixtureId,
					gameGoal.seq,
				],
			});
	}
	for (let i = 0; i < finish.states.length; i += STATE_CHUNK) {
		const chunk = finish.states.slice(i, i + STATE_CHUNK);
		await db
			.insert(gamePlayerState)
			.values(
				chunk.map(({ playerId, state }) => ({
					gameId,
					playerId,
					fitness: state.fitness,
					form: state.form,
					yellowCount: state.yellowCount,
					suspendedFor: state.suspendedFor,
					injuredFor: state.injuredFor,
				})),
			)
			.onConflictDoUpdate({
				target: [gamePlayerState.gameId, gamePlayerState.playerId],
				set: {
					fitness: sql`excluded.fitness`,
					form: sql`excluded.form`,
					yellowCount: sql`excluded.yellow_count`,
					suspendedFor: sql`excluded.suspended_for`,
					injuredFor: sql`excluded.injured_for`,
				},
			});
	}
	if (finish.next.seasonEnded) {
		// After the upsert above, so the last round's states do not overwrite the reset.
		// Injuries, bans and form carry over to the next season.
		await db.execute(
			sql`update dugout_game_player_state set fitness = 100, yellow_count = 0
				where game_id = ${gameId}`,
		);
		// The same leagues play the next season (no promotion or relegation yet).
		await db.execute(
			sql`insert into dugout_game_competition (game_id, season_no, tier, competition_season_id)
				select game_id, ${finish.next.seasonNo}, tier, competition_season_id
				from dugout_game_competition
				where game_id = ${gameId} and season_no = ${finish.from.seasonNo}
					and stage = 'league'
				on conflict do nothing`,
		);
	}
	const advanced = await db.execute(
		sql`update dugout_game
			set season_no = ${finish.next.seasonNo}, current_round = ${finish.next.round}
			where id = ${gameId} and season_no = ${finish.from.seasonNo}
				and current_round = ${finish.from.round}
			returning id`,
	);
	if (advanced.length === 0) {
		// Throwing rolls back the whole finish transaction.
		throw new AppError("roundMoved");
	}
}
