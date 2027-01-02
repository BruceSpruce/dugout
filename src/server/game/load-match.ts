// DB layer for the round flow: thin SQL, the logic lives in match-flow.ts.

import {
	and,
	type Column,
	eq,
	getTableColumns,
	inArray,
	isNull,
	or,
	sql,
} from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import {
	CAREER_COUNTRIES,
	type CareerCountry,
	careerLeagueOf,
} from "~/engine/career-leagues";
import { EXTRA_TIME_END, FULL_TIME } from "~/engine/live-match";
import { CALENDAR, playoffRoundsOf } from "~/engine/world-calendar";
import type { Db } from "~/import/api-football/load";
import { AppError } from "~/server/app-error";
import {
	fixture,
	gameGoal,
	gameLineup,
	gameLiveMatch,
	gamePlayerMatch,
	gamePlayerState,
	gameResult,
} from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { loadGameCoachTactics } from "~/server/engine-input/coaches";
import { loadSeasonMatchModel } from "~/server/engine-input/competition-season";
import { loadSeats } from "./coach-ranking";
import {
	CUP_DEFS,
	createCupRound,
	cupFirstRoundsDue,
	cupIdOf,
	loadCupCompetitionId,
	loadCupResults,
	loadCupsPlayedAt,
	type SuperCupHook,
} from "./cup";
import { writeCupDrawMessage } from "./inbox";
import { loadPlayerStates } from "./lineup";
import {
	loadCareer,
	loadCareerCountries,
	loadTotalRounds,
} from "./load-career";
import { loadSeasonClubs } from "./load-round-screen";
import {
	createPlayoffFinals,
	createPlayoffSemis,
	leaguesLiteral,
} from "./load-transition";
import type {
	CupFlowCompetition,
	FlowCompetition,
	FlowFixture,
	GamePosition,
	LiveMatchRow,
	LiveRowLite,
	LiveStatus,
	PlayedLeg,
	PlayedResult,
	RoundAppearance,
	RoundFinish,
	SeasonClub,
	StartInput,
	StoredOtherBackground,
} from "./match-flow";
import { loadGameSquads } from "./player-attributes";
import { coachOffsetsOf } from "./ranking";
import { SEED_SUFFIX } from "./transition";

const asRow = (r: typeof gameLiveMatch.$inferSelect): LiveMatchRow => ({
	gameId: r.gameId,
	fixtureId: r.fixtureId,
	seasonNo: r.seasonNo,
	round: r.round,
	seed: r.seed,
	setup: r.setup,
	background: r.background,
	otherBackground: r.otherBackground,
	changes: r.changes,
	minute: r.minute,
	status: r.status as LiveStatus,
});

/**
 * Columns of a live row without `background.states` and `background.appearances` (jsonb minus the
 * keys, cut in Postgres) and without `other_background`: the clock, changes, exit and the view run
 * on every tick and do not need the world's states, who played or the other countries.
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
	>`${gameLiveMatch.background} - 'states' - 'appearances'`,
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

/**
 * Live row (without states and appearances) locked for update (inside a transaction), only when
 * status = live.
 */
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
 * Locks the game row (inside a transaction) and checks that the game is exactly at `at`, the
 * position a step write starts from, like startSeasonInTx: a concurrent write of the same step
 * waits for the lock and then sees the new position. `gameNotFound` or `roundMoved`.
 */
export async function lockGamePosition(
	db: DbOrTx,
	gameId: number,
	at: GamePosition,
): Promise<void> {
	const [row] = await db.execute<{ season_no: number; current_round: number }>(
		sql`select season_no, current_round from dugout_game where id = ${gameId} for update`,
	);
	if (!row) throw new AppError("gameNotFound");
	if (
		Number(row.season_no) !== at.seasonNo ||
		Number(row.current_round) !== at.round
	) {
		throw new AppError("roundMoved");
	}
}

/**
 * Everything startRound and playStage need except the seed, for the whole world of the game's
 * season: per league its country, fixtures, rounds and match model, the same for the play-offs once
 * they exist (with the results of their played matches) and for each cup (its drawn rounds, its own
 * rounds and model); the squads with attributes from the squad
 * sources of season 1 (loadGameSquads, only the clubs with a fixture in the season); the coaching
 * seats' tactics and rating shifts (coach
 * points and the club's league tier in the season, coachOffsetsOf) and the game's player states.
 * `countryOf` gives the country of a league and its play-off (the registry of career leagues by
 * default); a cup has the country of its rules.
 * Null when the game is missing; throws AppError `worldNotLoaded` (params.leagues:
 * comma-separated league api ids) when a league of the season has no fixtures.
 */
export async function loadStartInput(
	db: DbOrTx,
	gameId: number,
	countryOf: (leagueApiId: number) => string = (leagueApiId) =>
		careerLeagueOf(leagueApiId).country,
): Promise<Omit<StartInput, "seed"> | null> {
	const career = await loadCareer(db, gameId);
	if (!career) return null;
	const { human } = career;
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
			country: countryOf(c.leagueApiId),
			totalRounds,
			matchModel: await loadSeasonMatchModel(db, c.competitionSeasonId),
		});
	}
	if (missing.length > 0) {
		throw new AppError("worldNotLoaded", { leagues: missing.join(",") });
	}
	const playoffs: FlowCompetition[] = [];
	for (const c of career.playoffs) {
		const country = countryOf(c.leagueApiId);
		playoffs.push({
			competitionSeasonId: c.competitionSeasonId,
			country,
			// Every round, also before the final exists; a play-out is one two-legged tie.
			totalRounds:
				c.squadSource === "game_playout" ? 2 : playoffRoundsOf(country),
			matchModel: await loadSeasonMatchModel(db, c.competitionSeasonId),
		});
	}
	const cup: CupFlowCompetition[] = [];
	for (const c of career.cup) {
		const id = cupIdOf(c.leagueApiId);
		cup.push({
			competitionSeasonId: c.competitionSeasonId,
			country: CUP_DEFS[id].country,
			cup: id,
			// All rounds of the cup, also before the later ones are drawn.
			totalRounds: CUP_DEFS[id].rounds,
			matchModel: await loadSeasonMatchModel(db, c.competitionSeasonId),
		});
	}
	const playoffIds = playoffs.map((c) => c.competitionSeasonId);
	const playoffResults =
		playoffIds.length === 0
			? []
			: await db
					.select({
						fixtureId: gameResult.fixtureId,
						homeGoals: gameResult.homeGoals,
						awayGoals: gameResult.awayGoals,
					})
					.from(gameResult)
					.innerJoin(fixture, eq(fixture.id, gameResult.fixtureId))
					.where(
						and(
							eq(gameResult.gameId, gameId),
							eq(gameResult.seasonNo, career.seasonNo),
							inArray(fixture.competitionSeasonId, playoffIds),
						),
					);
	// The first legs of the cup ties whose second leg is played at the game's position.
	const cupResults: PlayedLeg[] = [];
	for (const c of cup) {
		const round = CALENDAR.cupsAt(career.step).find(
			(r) => r.cup === c.cup,
		)?.round;
		if (round === undefined || CUP_DEFS[c.cup].legOf(round) !== 2) continue;
		cupResults.push(
			...(await loadCupResults(
				db,
				gameId,
				career.seasonNo,
				c.cup,
				c.competitionSeasonId,
				round - 1,
			)),
		);
	}
	const ids = [
		...career.competitions.map((c) => c.competitionSeasonId),
		...playoffIds,
		...cup.map((c) => c.competitionSeasonId),
	];
	const fixtureRows = await db.execute<{
		id: number;
		round: number;
		home_club_id: number;
		away_club_id: number;
		competition_season_id: number;
		seed_decides: boolean;
	}>(
		sql`select id, round, home_club_id, away_club_id, competition_season_id,
				coalesce(source_key like ${`%${SEED_SUFFIX}`}, false) as seed_decides
			from dugout_fixture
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
		...(f.seed_decides ? { seedDecides: true } : {}),
	}));
	// Only the clubs that play: the European pool has no fixtures, so its squads are never read here.
	const squads = await loadGameSquads(db, gameId, [
		...new Set(fixtures.flatMap((f) => [f.homeClubId, f.awayClubId])),
	]);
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
		playoffs,
		playoffResults,
		cup,
		cupResults,
		fixtures,
		squads,
		states: await loadPlayerStates(db, gameId),
		lineup: saved ?? null,
		existing: (existing?.status as LiveStatus | undefined) ?? null,
		tactics: await loadGameCoachTactics(db, gameId),
		// Employed coaches only (loadSeats): the rating shift of each club's current coach.
		ratingOffsets: coachOffsetsOf([
			...(await loadSeats(db, gameId, career.seasonNo)),
		]),
	};
}

/**
 * Writes a new live row, overwriting only a finished one; the matches of the other countries are
 * always empty at the start. False when a live match already exists (also under a concurrent start).
 */
export async function insertLiveRow(
	db: DbOrTx,
	row: LiveMatchRow,
): Promise<boolean> {
	const values = {
		fixtureId: row.fixtureId,
		seasonNo: row.seasonNo,
		round: row.round,
		seed: row.seed,
		setup: row.setup,
		background: row.background,
		otherBackground: null,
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

/**
 * Adds the matches of the other countries to the live row they were played for (same season,
 * position and seed), only while it is live and has none. One statement: when the end of the match
 * holds the row it waits, then finds the row finished. Never touches updated_at, which the abandon
 * rule counts from. Returns whether the row was written.
 */
export async function saveOtherBackground(
	db: DbOrTx,
	row: Pick<LiveRowLite, "gameId" | "seasonNo" | "round" | "seed">,
	other: StoredOtherBackground,
): Promise<boolean> {
	const written = await db
		.update(gameLiveMatch)
		.set({ otherBackground: other })
		.where(
			and(
				eq(gameLiveMatch.gameId, row.gameId),
				eq(gameLiveMatch.status, "live"),
				eq(gameLiveMatch.seasonNo, row.seasonNo),
				eq(gameLiveMatch.round, row.round),
				eq(gameLiveMatch.seed, row.seed),
				isNull(gameLiveMatch.otherBackground),
			),
		)
		.returning({ gameId: gameLiveMatch.gameId });
	return written.length > 0;
}

/**
 * Stores the matches of the other countries in the row the transaction took with claimFinish, so
 * that the finished row holds the whole round.
 */
export async function storeClaimedOtherBackground(
	tx: DbOrTx,
	gameId: number,
	other: StoredOtherBackground,
): Promise<void> {
	await tx
		.update(gameLiveMatch)
		.set({ otherBackground: other })
		.where(eq(gameLiveMatch.gameId, gameId));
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

/**
 * Clubs of the human's league and the game's results of the current season (for the live table);
 * `competitionSeasonId` is the competition of the "other matches": the human's league, in the
 * play-off steps the play-off competition holding his match (in Spain it can hang under another
 * league), at a cup position the cup played there (then `clubs`
 * holds every club of the cup's tiers, pool included for the FA Cup, so the other cup matches have
 * names; matchView shows no table there).
 */
export async function loadViewContext(
	db: Db,
	gameId: number,
): Promise<{
	clubs: SeasonClub[];
	results: PlayedResult[];
	leagueApiId: number;
	competitionSeasonId: number;
	/** Club id -> league api id of the cup's tiers; filled at a cup position only. */
	leagueOfClub: Map<number, number>;
	/** The user's match at this position belongs to the play-out against relegation. */
	playout: boolean;
} | null> {
	const career = await loadCareer(db, gameId);
	if (!career) return null;
	const cupAt = CALENDAR.cupAt(
		career.step,
		careerLeagueOf(career.human.leagueApiId).country,
	);
	const cup = cupAt
		? career.cup.find((c) => c.leagueApiId === cupAt.cup)
		: undefined;
	const leagueOfClub = new Map<number, number>();
	let clubs: SeasonClub[];
	if (cup && cupAt) {
		const { country, tiers } = CUP_DEFS[cupAt.cup];
		const leagues = career.competitions.filter(
			(c) =>
				tiers.includes(c.tier) &&
				careerLeagueOf(c.leagueApiId).country === country,
		);
		const perLeague = await Promise.all(
			leagues.map((c) => loadSeasonClubs(db, c.competitionSeasonId)),
		);
		perLeague.forEach((list, i) => {
			for (const club of list) {
				leagueOfClub.set(club.clubId, leagues[i]?.leagueApiId ?? 0);
			}
		});
		clubs = perLeague.flat();
	} else {
		clubs = await loadSeasonClubs(db, career.human.competitionSeasonId);
	}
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
	const playoffRound = CALENDAR.playoffRoundOf(
		career.step,
		careerLeagueOf(career.human.leagueApiId).country,
	);
	const playoffId =
		playoffRound === null || career.human.clubId === null
			? undefined
			: await loadPlayoffOfClub(
					db,
					career.playoffs.map((c) => c.competitionSeasonId),
					career.human.clubId,
					playoffRound,
				);
	return {
		clubs,
		leagueOfClub,
		leagueApiId: career.human.leagueApiId,
		playout: career.playoffs.some(
			(c) =>
				c.competitionSeasonId === playoffId && c.squadSource === "game_playout",
		),
		competitionSeasonId:
			cup?.competitionSeasonId ?? playoffId ?? career.human.competitionSeasonId,
		results: rows.map((r) => ({
			fixtureId: r.fixture_id,
			homeClubId: r.home_club_id,
			awayClubId: r.away_club_id,
			homeGoals: r.home_goals,
			awayGoals: r.away_goals,
		})),
	};
}

/** The competition of `competitionIds` in which the club plays round `round`; undefined = none. */
async function loadPlayoffOfClub(
	db: DbOrTx,
	competitionIds: number[],
	clubId: number,
	round: number,
): Promise<number | undefined> {
	if (competitionIds.length === 0) return undefined;
	const [row] = await db
		.select({ id: fixture.competitionSeasonId })
		.from(fixture)
		.where(
			and(
				inArray(fixture.competitionSeasonId, competitionIds),
				eq(fixture.round, round),
				or(eq(fixture.homeClubId, clubId), eq(fixture.awayClubId, clubId)),
			),
		)
		.limit(1);
	return row?.id;
}

/**
 * Atomic takeover of the end of the round (plan-review F2): flips a live row at minute 90 or 120
 * to finished and returns it; null when there is none (not live, at another minute, already
 * finished). A knockout match at 90 that goes on to extra time is rejected by finishRound
 * (`matchStillRunning`), which rolls the takeover back.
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
				inArray(gameLiveMatch.minute, [FULL_TIME, EXTRA_TIME_END]),
			),
		)
		.returning();
	return r ? asRow(r) : null;
}

/** One element of a Postgres array literal. */
function arrayElement(v: number | boolean | string | null | undefined): string {
	if (v === null || v === undefined) return "NULL";
	if (typeof v === "boolean") return v ? "t" : "f";
	if (typeof v === "number") return String(v);
	return `"${v.replace(/[\\"]/g, "\\$&")}"`;
}

/**
 * For an `insert ... select * from unnest(...)`: the joined column names of the table and one array
 * per column, with the values of the rows. Both come from the table's columns, in the same order.
 */
function unnestColumns(
	table: PgTable,
	rows: Record<string, Parameters<typeof arrayElement>[0]>[],
) {
	const columns = Object.entries(getTableColumns(table));
	const names = sql.join(
		columns.map(([, c]) => sql.identifier(c.name)),
		sql`, `,
	);
	const arrays = sql.join(
		columns.map(([key, c]) => {
			const literal = `{${rows.map((r) => arrayElement(r[key])).join(",")}}`;
			return sql`${literal}::${sql.raw(c.getSQLType())}[]`;
		}),
		sql`, `,
	);
	return { names, arrays };
}

/**
 * Inserts the appearances of a step in one statement, on conflict do nothing. unnest with one
 * array parameter per column instead of one parameter per value (31 per row): measured 58 ms vs
 * 238 ms for 1,888 rows. The columns come from the table, so a new one cannot be missed.
 */
export async function insertAppearances(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
	appearances: RoundAppearance[],
): Promise<void> {
	if (appearances.length === 0) return;
	const t = gamePlayerMatch;
	const rows: (typeof t.$inferInsert)[] = appearances.map((a) => ({
		gameId,
		seasonNo,
		...a,
		red: a.red === "none" ? null : a.red,
	}));
	const { names, arrays } = unnestColumns(t, rows);
	const conflict = sql.join(
		[t.gameId, t.seasonNo, t.fixtureId, t.playerId].map((c) =>
			sql.identifier(c.name),
		),
		sql`, `,
	);
	await db.execute(
		sql`insert into ${t} (${names})
			select * from unnest(${arrays})
			on conflict (${conflict}) do nothing`,
	);
}

/**
 * Upserts the player states of a step in one statement, unnest with one array parameter per column:
 * measured 43 ms vs 175 ms for 5,192 states. A stored state is overwritten in every column outside
 * the key. A player may be in the list only once.
 */
export async function upsertPlayerStates(
	db: DbOrTx,
	gameId: number,
	states: RoundFinish["states"],
): Promise<void> {
	if (states.length === 0) return;
	const t = gamePlayerState;
	const rows: (typeof t.$inferInsert)[] = states.map(({ playerId, state }) => ({
		gameId,
		playerId,
		...state,
	}));
	const { names, arrays } = unnestColumns(t, rows);
	const key: Column[] = [t.gameId, t.playerId];
	const conflict = sql.join(
		key.map((c) => sql.identifier(c.name)),
		sql`, `,
	);
	const updates = sql.join(
		Object.values(getTableColumns(t))
			.filter((c) => !key.includes(c))
			.map(
				(c) =>
					sql`${sql.identifier(c.name)} = excluded.${sql.identifier(c.name)}`,
			),
		sql`, `,
	);
	await db.execute(
		sql`insert into ${t} (${names})
			select * from unnest(${arrays})
			on conflict (${conflict}) do update set ${updates}`,
	);
}

/**
 * What a write entering a play-off round of a country prepares: before its round 1 (after its last
 * league step) yellow cards 0 for its players and its first play-off matches, before round 3 its
 * finals. The countries enter their play-offs at different positions.
 */
async function enterPlayoffRounds(
	db: DbOrTx,
	gameId: number,
	{ from, next }: Pick<RoundFinish, "from" | "next">,
): Promise<void> {
	const entered = CAREER_COUNTRIES.map((country) => ({
		country,
		round: CALENDAR.playoffRoundOf(next.round, country),
	})).filter(({ round }) => round === 1 || round === 3);
	if (entered.length === 0) return;
	const countries = await loadCareerCountries(db, gameId);
	for (const { country, round } of entered) {
		if (!countries.includes(country)) continue;
		if (round === 3) {
			await createPlayoffFinals(db, gameId, from.seasonNo, country);
			continue;
		}
		// After the upsert of the states, so the last step's cards do not overwrite the reset. The
		// play-offs count their own yellow cards; injuries, bans and form carry over.
		await resetYellowCards(
			db,
			gameId,
			from.seasonNo,
			countries.length === 1 ? null : country,
		);
		await createPlayoffSemis(db, gameId, from.seasonNo, country);
	}
}

/** Yellow cards 0 for every player of the game, or of the clubs in the leagues of `country`. */
async function resetYellowCards(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
	country: CareerCountry | null,
): Promise<void> {
	const ofCountry =
		country === null
			? sql``
			: sql` and player_id in (
				select a.player_id from dugout_game_player_attributes a
				where a.game_id = ${gameId} and a.club_id in (
					select f.home_club_id
					from dugout_game_competition gc
					join dugout_competition_season cs on cs.id = gc.competition_season_id
					join dugout_fixture f on f.competition_season_id = gc.competition_season_id
					where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'
						and cs.league_api_id = any(${leaguesLiteral(country)}::int[])))`;
	await db.execute(
		sql`update dugout_game_player_state set yellow_count = 0
			where game_id = ${gameId}${ofCountry}`,
	);
}

/**
 * Writes a step (of a live row or of playStage): results, goals and appearances of every match of
 * its steps in `finish.from.seasonNo` (on conflict do nothing), player states (upsert);
 * what the play-offs of a country need at the position after it (enterPlayoffRounds); per cup of the
 * career's countries its round 1 when the range reaches its draw position (cupFirstRoundsDue, not
 * drawn yet), after its round k (not the final) round k + 1, each with its cupDraw message when it
 * is drawn (CupRules.isDrawn; `hooks`: no super cups); then moves the game to `finish.next` guarded by
 * `finish.from` (the step it started at).
 */
export async function writeRoundFinish(
	db: DbOrTx,
	gameId: number,
	finish: RoundFinish,
	hooks: SuperCupHook = {},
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
	// Appearances too: never an increment, a repeated finish adds no rows.
	await insertAppearances(db, gameId, finish.from.seasonNo, finish.appearances);
	await upsertPlayerStates(db, gameId, finish.states);
	await enterPlayoffRounds(db, gameId, finish);
	// Each cup: round 1 in the write whose range reaches its draw position (one position before
	// the cup position; a career saved there before it was drawn gets it in the write entering the
	// cup position), every later round in the write of the round before (after its results above,
	// which decide the winners).
	const due = cupFirstRoundsDue(finish.from.round, finish.next.round).filter(
		(cup) => hooks.superCups !== false || !CUP_DEFS[cup].superCup,
	);
	const countries = due.length > 0 ? await loadCareerCountries(db, gameId) : [];
	for (const cup of due) {
		if (!countries.includes(CUP_DEFS[cup].country)) continue;
		if (
			(await loadCupCompetitionId(db, gameId, finish.from.seasonNo, cup)) !==
			null
		) {
			continue;
		}
		const pairs = await createCupRound(
			db,
			gameId,
			finish.from.seasonNo,
			cup,
			1,
		);
		if (!CUP_DEFS[cup].isDrawn(1)) continue;
		await writeCupDrawMessage(db, gameId, finish.from.seasonNo, cup, 1, pairs);
	}
	for (const { cup, round } of await loadCupsPlayedAt(
		db,
		gameId,
		finish.from.seasonNo,
		finish.from.round,
	)) {
		if (round >= CUP_DEFS[cup].rounds) continue;
		const next = round + 1;
		const pairs = await createCupRound(
			db,
			gameId,
			finish.from.seasonNo,
			cup,
			next,
		);
		// A second leg is not drawn, nor is a super cup.
		if (!CUP_DEFS[cup].isDrawn(next)) continue;
		await writeCupDrawMessage(
			db,
			gameId,
			finish.from.seasonNo,
			cup,
			next,
			pairs,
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
