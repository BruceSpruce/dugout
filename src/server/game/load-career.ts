// DB layer of the career: the game's position, the human's seat and league, and the world of the
// game's current season (dugout_game_coach, dugout_game_competition). Thin SQL; the world is
// built by the pure functions in world.ts.

import { inArray, sql } from "drizzle-orm";

import type { PlayerAttributes } from "~/engine/attributes";
import { computeTierAttributes } from "~/engine/tier-strength";
import type { Db } from "~/import/api-football/load";
import { AppError, type AppErrorData, appError } from "~/server/app-error";
import { coach, game, gameCoach, gameCompetition } from "~/server/db/schema";
import { loadAttributesInput } from "~/server/engine-input/attributes-input";
import { assignSeasonGoals, squadMinutes } from "./coach-goals";
import { seedCoachPoints } from "./coach-ranking";
import { loadLeagueAggregates } from "./leagues";
import { loadSeasonClubs } from "./load-round-screen";
import {
	buildWorld,
	type CareerStage,
	careerStageOf,
	coachSeats,
	POOL_TIER,
	pickRandomClub,
	type SquadSourceCompetition,
	START_TIER,
	squadSourcesOf,
	type WorldCompetition,
	worldSquads,
} from "./world";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** The database or a transaction. */
export type DbOrTx = Db | Tx;

export type CareerCompetition = {
	tier: number;
	competitionSeasonId: number;
	leagueApiId: number;
};

export type Career = {
	gameId: number;
	seasonNo: number;
	/** dugout_game.current_round: the world step 1..WORLD_STEPS (world-calendar.ts). */
	step: number;
	human: {
		clubId: number;
		coachId: number;
		name: string;
		competitionSeasonId: number;
		leagueApiId: number;
		tier: number;
	};
	/** The leagues of the current season (no play-offs), by tier then competition season id. */
	competitions: CareerCompetition[];
	/** The play-off competitions of the current season (none before its last league step). */
	playoffs: CareerCompetition[];
};

/**
 * The career of a game: position, the human seat and its league in the current season (the world
 * league whose fixtures include the human's club). Null when the game, its human seat or
 * the human's league in the current season is missing.
 */
export async function loadCareer(
	db: DbOrTx,
	gameId: number,
): Promise<Career | null> {
	const rows = await db.execute<{
		stage: "league" | "playoff";
		season_no: number;
		current_round: number;
		coach_id: number | null;
		club_id: number | null;
		coach_name: string | null;
		tier: number;
		competition_season_id: number;
		league_api_id: number;
		is_human_league: boolean;
	}>(
		sql`select g.season_no, g.current_round, h.id as coach_id, h.club_id, h.name as coach_name,
				gc.stage, gc.tier, gc.competition_season_id, cs.league_api_id,
				exists (
					select 1 from dugout_fixture f
					where f.competition_season_id = gc.competition_season_id
						and (f.home_club_id = h.club_id or f.away_club_id = h.club_id)
				) as is_human_league
			from dugout_game g
			left join dugout_game_coach h on h.game_id = g.id and h.is_human
			join dugout_game_competition gc on gc.game_id = g.id and gc.season_no = g.season_no
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where g.id = ${gameId}
			order by gc.tier, gc.competition_season_id`,
	);
	const first = rows[0];
	const own = rows.find((r) => r.stage === "league" && r.is_human_league);
	const ofStage = (stage: "league" | "playoff"): CareerCompetition[] =>
		rows
			.filter((r) => r.stage === stage)
			.map((r) => ({
				tier: r.tier,
				competitionSeasonId: r.competition_season_id,
				leagueApiId: r.league_api_id,
			}));
	if (
		!first ||
		!own ||
		first.club_id === null ||
		first.coach_id === null ||
		first.coach_name === null
	) {
		return null;
	}
	return {
		gameId,
		seasonNo: first.season_no,
		step: first.current_round,
		human: {
			clubId: first.club_id,
			coachId: first.coach_id,
			name: first.coach_name,
			competitionSeasonId: own.competition_season_id,
			leagueApiId: own.league_api_id,
			tier: own.tier,
		},
		competitions: ofStage("league"),
		playoffs: ofStage("playoff"),
	};
}

/** Last round of a competition season's fixtures; null when it has none. */
export async function loadTotalRounds(
	db: DbOrTx,
	competitionSeasonId: number,
): Promise<number | null> {
	const rows = await db.execute<{ total_rounds: number | null }>(
		sql`select max(round) as total_rounds from dugout_fixture
			where competition_season_id = ${competitionSeasonId}`,
	);
	return rows[0]?.total_rounds ?? null;
}

/** The competitions the squads of a game come from (squadSourcesOf over its season 1). */
export async function loadSquadSources(
	db: DbOrTx,
	gameId: number,
): Promise<SquadSourceCompetition[]> {
	const rows = await db.execute<{
		season_no: number;
		stage: string;
		owner_game_id: number | null;
		competition_season_id: number;
		league_api_id: number;
	}>(
		sql`select gc.season_no, gc.stage, cs.game_id as owner_game_id, gc.competition_season_id,
				cs.league_api_id
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = 1`,
	);
	return squadSourcesOf(
		rows.map((r) => ({
			seasonNo: r.season_no,
			stage: r.stage,
			ownerGameId: r.owner_game_id,
			competitionSeasonId: r.competition_season_id,
			leagueApiId: r.league_api_id,
		})),
	);
}

/**
 * One club per player of the career's world (worldSquads over every squad row of the squad source
 * competitions: minutes and minute-weighted rating of that competition season, its tier); the same
 * in every season of the game. Throws with the club's name when a world club keeps fewer than 11
 * players.
 */
export async function loadWorldClubOf(
	db: DbOrTx,
	sources: SquadSourceCompetition[],
): Promise<Map<number, number>> {
	if (sources.length === 0) return new Map();
	const tierOf = new Map(sources.map((s) => [s.competitionSeasonId, s.tier]));
	const ids = sql.join(
		sources.map((s) => sql`${s.competitionSeasonId}`),
		sql`, `,
	);
	const rows = await db.execute<{
		competition_season_id: number;
		player_id: number;
		club_id: number;
		minutes: number;
		rating: number | null;
	}>(
		sql`select m.competition_season_id, m.player_id, m.club_id,
				coalesce(sum(s.minutes), 0)::int as minutes,
				(sum(s.rating * s.minutes) filter (where s.rating is not null and s.minutes > 0)
					/ nullif(sum(s.minutes) filter (where s.rating is not null and s.minutes > 0), 0))::float8
					as rating
			from dugout_squad_member m
			left join dugout_player_season_stats s
				on s.competition_season_id = m.competition_season_id and s.player_id = m.player_id
			where m.competition_season_id in (${ids})
			group by m.competition_season_id, m.player_id, m.club_id`,
	);
	const clubs = await db.execute<{ club_id: number; name: string }>(
		sql`select c.id as club_id, c.name from dugout_club c
			where c.id in (
				select home_club_id from dugout_fixture where competition_season_id in (${ids})
				union
				select away_club_id from dugout_fixture where competition_season_id in (${ids})
			)`,
	);
	return worldSquads(
		rows.map((r) => ({
			playerId: r.player_id,
			clubId: r.club_id,
			tier: tierOf.get(r.competition_season_id) ?? POOL_TIER,
			minutes: Number(r.minutes),
			rating: r.rating === null ? null : Number(r.rating),
		})),
		clubs.map((c) => ({ clubId: c.club_id, name: c.name })),
	);
}

/**
 * Squad of every club of the career's world with its attributes on the career-wide scale
 * (computeTierAttributes per squad source competition, at its tier), each player in one club
 * (loadWorldClubOf, with its `worldSquadTooSmall`); the same in every season of the game.
 */
export async function loadWorldSquads(
	db: DbOrTx,
	gameId: number,
): Promise<Map<number, PlayerAttributes[]>> {
	const sources = await loadSquadSources(db, gameId);
	const clubOf = await loadWorldClubOf(db, sources);
	const squads = new Map<number, PlayerAttributes[]>();
	for (const s of sources) {
		const attrs = await loadAttributesInput(db, s.competitionSeasonId);
		if (!attrs) {
			// game_competition references the row, so it cannot be missing.
			throw new Error(
				`load-career: no competition season ${s.competitionSeasonId}`,
			);
		}
		for (const p of computeTierAttributes(attrs.players, s.tier)) {
			if (clubOf.get(p.playerId) !== p.clubId) continue;
			const list = squads.get(p.clubId);
			if (list) list.push(p);
			else squads.set(p.clubId, [p]);
		}
	}
	return squads;
}

export type CareerListItem = {
	gameId: number;
	coachName: string;
	clubName: string;
	/** Name from the database; the UI translates `leagueApiId` (career.league.<id>) first. */
	leagueName: string;
	leagueApiId: number | null;
	seasonNo: number;
	/** The human's league round at the game's world step, the play-offs or the season end. */
	stage: CareerStage;
	createdAt: Date;
};

/** Saved careers, newest first: the human's seat, club and league in the current season. */
export async function loadCareerList(db: DbOrTx): Promise<CareerListItem[]> {
	const rows = await db.execute<{
		game_id: number;
		coach_name: string;
		club_name: string;
		league_name: string | null;
		league_api_id: number | null;
		total_rounds: number | null;
		season_no: number;
		current_round: number;
		created_at: Date | string;
	}>(
		sql`select g.id as game_id, h.name as coach_name, c.name as club_name, l.name as league_name,
				l.league_api_id, l.total_rounds, g.season_no, g.current_round, g.created_at
			from dugout_game g
			join dugout_game_coach h on h.game_id = g.id and h.is_human
			join dugout_club c on c.id = h.club_id
			left join lateral (
				select cs.name, cs.league_api_id,
					(select max(f.round) from dugout_fixture f
						where f.competition_season_id = gc.competition_season_id) as total_rounds
				from dugout_game_competition gc
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				where gc.game_id = g.id and gc.season_no = g.season_no and gc.stage = 'league'
					and exists (
						select 1 from dugout_fixture f
						where f.competition_season_id = gc.competition_season_id
							and (f.home_club_id = h.club_id or f.away_club_id = h.club_id)
					)
				order by gc.tier, gc.competition_season_id limit 1
			) l on true
			order by g.created_at desc, g.id desc`,
	);
	return rows.map((r) => ({
		gameId: r.game_id,
		coachName: r.coach_name,
		clubName: r.club_name,
		leagueName: r.league_name ?? "",
		leagueApiId: r.league_api_id,
		seasonNo: r.season_no,
		stage: careerStageOf(r.current_round, r.total_rounds),
		createdAt: new Date(r.created_at),
	}));
}

type SeasonClub = Awaited<ReturnType<typeof loadSeasonClubs>>[number];

export type WorldClubs = (WorldCompetition & {
	name: string;
	clubs: (SeasonClub & {
		coach: { name: string; formation: string } | null;
	})[];
})[];

/**
 * The world a new career would play, each competition with its clubs (alphabetical) and their
 * global coach; `worldNotLoaded` when a world league has no playable version.
 */
export async function loadWorldClubs(
	db: Db,
): Promise<
	{ ok: true; world: WorldClubs } | { ok: false; error: AppErrorData }
> {
	const aggregates = await loadLeagueAggregates(db);
	const built = buildWorld(aggregates);
	if (!built.ok) return { ok: false, error: built.error };
	const nameOf = new Map(
		aggregates.map((a) => [a.competitionSeasonId, a.name]),
	);
	const withClubs = await Promise.all(
		built.competitions.map(async (c) => ({
			...c,
			name: nameOf.get(c.competitionSeasonId) ?? "",
			clubs: await loadSeasonClubs(db, c.competitionSeasonId),
		})),
	);
	const clubIds = withClubs.flatMap((c) => c.clubs.map((k) => k.clubId));
	const coaches =
		clubIds.length > 0
			? await db
					.select({
						clubId: coach.clubId,
						name: coach.name,
						formation: coach.formation,
					})
					.from(coach)
					.where(inArray(coach.clubId, clubIds))
			: [];
	const coachOf = new Map(coaches.map((c) => [c.clubId, c]));
	return {
		ok: true,
		world: withClubs.map((c) => ({
			...c,
			clubs: c.clubs.map((k) => {
				const found = coachOf.get(k.clubId);
				return {
					...k,
					coach: found
						? { name: found.name, formation: found.formation }
						: null,
				};
			}),
		})),
	};
}

/**
 * Creates a career in one transaction: the game, the world of season 1 (game_competition), a
 * coaching seat for every club of the world, the human's at `clubId` (a club of tiers 1-4) or at a
 * random League Two club, the seats' start points and ranking and their goals of season 1.
 * `clubNotInWorld` for a club outside tiers 1-4, `worldSquadTooSmall` when a club of the world
 * keeps fewer than 11 players after the world's player assignment.
 */
export async function createCareer(
	db: Db,
	input: { clubId?: number; coachName: string; rng: () => number },
): Promise<
	| { ok: true; gameId: number; clubId: number }
	| { ok: false; error: AppErrorData }
> {
	const loaded = await loadWorldClubs(db);
	if (!loaded.ok) return loaded;
	const { world } = loaded;
	const playable = world.filter((c) => c.tier < POOL_TIER);
	let clubId = input.clubId;
	if (clubId === undefined) {
		clubId = pickRandomClub(
			world
				.filter((c) => c.tier === START_TIER)
				.flatMap((c) => c.clubs.map((k) => k.clubId)),
			input.rng,
		);
	} else if (!playable.some((c) => c.clubs.some((k) => k.clubId === clubId))) {
		return { ok: false, error: appError("clubNotInWorld") };
	}
	const seats = coachSeats(
		world.flatMap((c) => c.clubs.map((k) => k.clubId)),
		world.flatMap((c) =>
			c.clubs.flatMap((k) =>
				k.coach ? [{ clubId: k.clubId, ...k.coach }] : [],
			),
		),
		clubId,
		input.coachName,
	);
	let gameId: number | null;
	try {
		gameId = await db.transaction(async (tx) => {
			const [created] = await tx
				.insert(game)
				.values({})
				.returning({ id: game.id });
			if (!created) return null;
			await tx.insert(gameCompetition).values(
				world.map((c) => ({
					gameId: created.id,
					seasonNo: 1,
					tier: c.tier,
					competitionSeasonId: c.competitionSeasonId,
				})),
			);
			await tx
				.insert(gameCoach)
				.values(seats.map((s) => ({ gameId: created.id, ...s })));
			// Every club of the world keeps >= 11 players after the world's player assignment, or
			// the career would fail at its first start; worldSquadTooSmall rolls the creation back.
			const squads = await loadWorldSquads(tx, created.id);
			const places = await seedCoachPoints(tx, created.id);
			await assignSeasonGoals(tx, created.id, 1, {
				leagues: Object.fromEntries(
					world.map((c) => [c.leagueApiId, c.clubs.map((k) => k.clubId)]),
				),
				previousPlaces: new Map(
					[...places].map(([id, place]) => [id, place.position]),
				),
				minutes: squadMinutes(squads),
				squads,
			});
			return created.id;
		});
	} catch (e) {
		if (e instanceof AppError && e.code === "worldSquadTooSmall") {
			return { ok: false, error: appError(e.code, e.params) };
		}
		throw e;
	}
	if (gameId === null)
		return { ok: false, error: appError("gameCreateFailed") };
	return { ok: true, gameId, clubId };
}
