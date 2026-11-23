// DB layer of the career: the game's position, the human's seat and league, and the world of the
// game's current season (dugout_game_coach, dugout_game_competition). Thin SQL; the world is
// built by the pure functions in world.ts.

import { inArray, sql } from "drizzle-orm";

import type { Db } from "~/import/api-football/load";
import { type AppErrorData, appError } from "~/server/app-error";
import { coach, game, gameCoach, gameCompetition } from "~/server/db/schema";
import { loadLeagueAggregates } from "./leagues";
import { loadSeasonClubs } from "./load-round-screen";
import {
	buildWorld,
	coachSeats,
	POOL_TIER,
	pickRandomClub,
	START_TIER,
	type WorldCompetition,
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
	/** dugout_game.current_round: still the round of the human's league in this phase. */
	step: number;
	human: {
		clubId: number;
		coachId: number;
		name: string;
		competitionSeasonId: number;
		leagueApiId: number;
		tier: number;
	};
	/** The world of the current season, by tier then competition season id. */
	competitions: CareerCompetition[];
};

/**
 * The career of a game: position, the human seat and its league in the current season (the world
 * competition whose fixtures include the human's club). Null when the game, its human seat or
 * the human's league in the current season is missing.
 */
export async function loadCareer(
	db: DbOrTx,
	gameId: number,
): Promise<Career | null> {
	const rows = await db.execute<{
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
				gc.tier, gc.competition_season_id, cs.league_api_id,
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
	const own = rows.find((r) => r.is_human_league);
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
		competitions: rows.map((r) => ({
			tier: r.tier,
			competitionSeasonId: r.competition_season_id,
			leagueApiId: r.league_api_id,
		})),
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

export type CareerListItem = {
	gameId: number;
	coachName: string;
	clubName: string;
	leagueName: string;
	seasonNo: number;
	currentRound: number;
	createdAt: Date;
};

/** Saved careers, newest first: the human's seat, club and league in the current season. */
export async function loadCareerList(db: DbOrTx): Promise<CareerListItem[]> {
	const rows = await db.execute<{
		game_id: number;
		coach_name: string;
		club_name: string;
		league_name: string | null;
		season_no: number;
		current_round: number;
		created_at: Date | string;
	}>(
		sql`select g.id as game_id, h.name as coach_name, c.name as club_name, l.name as league_name,
				g.season_no, g.current_round, g.created_at
			from dugout_game g
			join dugout_game_coach h on h.game_id = g.id and h.is_human
			join dugout_club c on c.id = h.club_id
			left join lateral (
				select cs.name from dugout_game_competition gc
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				where gc.game_id = g.id and gc.season_no = g.season_no
					and exists (
						select 1 from dugout_fixture f
						where f.competition_season_id = gc.competition_season_id
							and (f.home_club_id = h.club_id or f.away_club_id = h.club_id)
					)
				order by gc.tier limit 1
			) l on true
			order by g.created_at desc, g.id desc`,
	);
	return rows.map((r) => ({
		gameId: r.game_id,
		coachName: r.coach_name,
		clubName: r.club_name,
		leagueName: r.league_name ?? "",
		seasonNo: r.season_no,
		currentRound: r.current_round,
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
 * Creates a career in one transaction: the game, the world of season 1 (game_competition) and a
 * coaching seat for every club of the world, the human's at `clubId` (a club of tiers 1-4) or at a
 * random League Two club. `clubNotInWorld` for a club outside tiers 1-4.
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
	const gameId = await db.transaction(async (tx) => {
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
		return created.id;
	});
	if (gameId === null)
		return { ok: false, error: appError("gameCreateFailed") };
	return { ok: true, gameId, clubId };
}
