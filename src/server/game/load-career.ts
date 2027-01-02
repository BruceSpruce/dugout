// DB layer of the career: the game's position, the human's seat and league, and the world of the
// game's current season (dugout_game_coach, dugout_game_competition). Thin SQL; the world is
// built by the pure functions in world.ts.

import { and, eq, inArray, sql } from "drizzle-orm";

import type { PlayerAttributes } from "~/engine/attributes";
import {
	CAREER_COUNTRIES,
	type CareerCountry,
	careerLeagueOf,
	countryRank,
	findCareerLeague,
} from "~/engine/career-leagues";
import { START_SWAPS } from "~/engine/start-swap";
import type { Db } from "~/import/api-football/load";
import { EUROPE_POOL } from "~/import/world/europe-pool";
import { AppError, type AppErrorData, appError } from "~/server/app-error";
import {
	club,
	coach,
	game,
	gameCoach,
	gameCoachSpell,
	gameCompetition,
	gameStartSwap,
} from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { lastSpellClubId, viewedLeague } from "./career-club";
import { assignSeasonGoals, squadMinutes } from "./coach-goals";
import { seedCoachPoints } from "./coach-ranking";
import {
	createSeasonOpener,
	cupIdOf,
	type SuperCupHook,
	seasonStartOf,
} from "./cup";
import { loadPoolSeason } from "./europe-pool";
import { loadLeagueAggregates } from "./leagues";
import { loadSeasonClubs } from "./load-round-screen";
import { loadGameSquads, snapshotWorldAttributes } from "./player-attributes";
import type { PlayoffSource } from "./transition";
import {
	buildWorld,
	type CareerStage,
	careerStageOf,
	coachSeats,
	pickStartClub,
	START_COUNTRY,
	START_TIER,
	type WorldCompetition,
} from "./world";

export type CareerCompetition = {
	tier: number;
	competitionSeasonId: number;
	leagueApiId: number;
};

export type Career = {
	gameId: number;
	seasonNo: number;
	/** dugout_game.current_round: the position in the season (CALENDAR, world-calendar.ts). */
	step: number;
	human: {
		/** The human's current club; null while he is unemployed (sacked, waiting for offers). */
		clubId: number | null;
		/** Whether he has a club (`clubId` not null). */
		employed: boolean;
		coachId: number;
		name: string;
		/**
		 * The league the career shows (viewedLeague): his club's league; for an unemployed human the
		 * league of the club of his last spell in the current season, else the top league.
		 */
		competitionSeasonId: number;
		leagueApiId: number;
		tier: number;
		/** Coach points of the human seat (0 in a career without start points). */
		points: number;
		/** Whether the game has its start points (dugout_game.ranking_seeded_at set). */
		seeded: boolean;
	};
	/** The leagues of the current season (no play-offs), by country, tier, then competition season id. */
	competitions: CareerCompetition[];
	/**
	 * The play-off competitions of the current season (none before the last league step of their
	 * country); Spain's play-out shares its league id with a promotion play-off.
	 */
	playoffs: (CareerCompetition & { squadSource: PlayoffSource })[];
	/**
	 * The cups of the current season, one row per cup (`leagueApiId` = the cup id; a cup is missing
	 * before its first round is drawn). Never part of `competitions`: their fixtures are not league
	 * rounds.
	 */
	cup: CareerCompetition[];
};

/**
 * The career of a game: position, the human seat and the league it shows in the current season
 * (viewedLeague: the world league whose fixtures include the human's club, or for an unemployed
 * human the club of his last spell, else the top league). Null when the game or its human seat is
 * missing, or an employed human's club is in no league of the current season.
 */
export async function loadCareer(
	db: DbOrTx,
	gameId: number,
): Promise<Career | null> {
	const rows = await db.execute<{
		stage: "league" | "playoff" | "cup";
		season_no: number;
		current_round: number;
		coach_id: number | null;
		club_id: number | null;
		coach_name: string | null;
		points: number | null;
		seeded: boolean;
		tier: number;
		competition_season_id: number;
		league_api_id: number;
		squad_source: string;
		is_human_league: boolean;
	}>(
		sql`select g.season_no, g.current_round, h.id as coach_id, h.club_id, h.name as coach_name,
				h.points, g.ranking_seeded_at is not null as seeded,
				gc.stage, gc.tier, gc.competition_season_id, cs.league_api_id, cs.squad_source,
				exists (
					select 1 from dugout_fixture f
					where f.competition_season_id = gc.competition_season_id
						and (f.home_club_id = h.club_id or f.away_club_id = h.club_id)
				) as is_human_league
			from dugout_game g
			-- The human's current club (null while he is unemployed).
			left join dugout_game_coach h on h.game_id = g.id and h.is_human
			join dugout_game_competition gc on gc.game_id = g.id and gc.season_no = g.season_no
				-- The European pool (a row of season 1) plays nothing.
				and gc.stage <> 'pool'
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where g.id = ${gameId}
			order by gc.tier, gc.competition_season_id`,
	);
	const first = rows[0];
	if (!first || first.coach_id === null || first.coach_name === null) {
		return null;
	}
	const employed = first.club_id !== null;
	// Unemployed: the leagues that hold the club of his last spell.
	const lastClubLeagues = employed
		? null
		: await loadLastClubLeagues(db, gameId, first.coach_id, first.season_no);
	const own = viewedLeague(
		rows.map((r) => ({
			...r,
			competitionSeasonId: r.competition_season_id,
			country: findCareerLeague(r.league_api_id)?.country,
			hasClub:
				lastClubLeagues === null
					? r.is_human_league
					: lastClubLeagues.has(r.competition_season_id),
		})),
		employed,
	);
	if (!own) return null;
	const rowsOf = (stage: "league" | "playoff" | "cup") =>
		rows
			.filter((r) => r.stage === stage)
			// Stable: within a country the order of the query (tier, competition season id).
			.sort(
				(a, b) => countryRank(a.league_api_id) - countryRank(b.league_api_id),
			);
	const competitionOf = (r: (typeof rows)[number]): CareerCompetition => ({
		tier: r.tier,
		competitionSeasonId: r.competition_season_id,
		leagueApiId: r.league_api_id,
	});
	return {
		gameId,
		seasonNo: first.season_no,
		step: first.current_round,
		human: {
			clubId: first.club_id,
			employed,
			coachId: first.coach_id,
			name: first.coach_name,
			competitionSeasonId: own.competition_season_id,
			leagueApiId: own.league_api_id,
			tier: own.tier,
			points: Number(first.points ?? 0),
			seeded: first.seeded,
		},
		competitions: rowsOf("league").map(competitionOf),
		playoffs: rowsOf("playoff").map((r) => ({
			...competitionOf(r),
			squadSource: r.squad_source as PlayoffSource,
		})),
		cup: rowsOf("cup").map(competitionOf),
	};
}

/** The countries with a league in the game's current season (CAREER_COUNTRIES order); [] for an unknown game. */
export async function loadCareerCountries(
	db: DbOrTx,
	gameId: number,
): Promise<CareerCountry[]> {
	const rows = await db.execute<{ league_api_id: number }>(
		sql`select cs.league_api_id
			from dugout_game g
			join dugout_game_competition gc on gc.game_id = g.id and gc.season_no = g.season_no
				and gc.stage = 'league'
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where g.id = ${gameId}`,
	);
	const found = new Set(
		rows.map((r) => findCareerLeague(r.league_api_id)?.country),
	);
	return CAREER_COUNTRIES.filter((c) => found.has(c));
}

/**
 * The league competitions of season `seasonNo` whose fixtures include the club of the coach's
 * last spell (lastSpellClubId); empty without spells.
 */
async function loadLastClubLeagues(
	db: DbOrTx,
	gameId: number,
	coachId: number,
	seasonNo: number,
): Promise<Set<number>> {
	const spells = await db
		.select({
			clubId: gameCoachSpell.clubId,
			fromSeason: gameCoachSpell.fromSeason,
			fromPosition: gameCoachSpell.fromPosition,
			toSeason: gameCoachSpell.toSeason,
			toPosition: gameCoachSpell.toPosition,
		})
		.from(gameCoachSpell)
		.where(
			and(
				eq(gameCoachSpell.gameId, gameId),
				eq(gameCoachSpell.coachId, coachId),
			),
		);
	const clubId = lastSpellClubId(spells);
	if (clubId === null) return new Set();
	const rows = await db.execute<{ competition_season_id: number }>(
		sql`select gc.competition_season_id
			from dugout_game_competition gc
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'
				and exists (
					select 1 from dugout_fixture f
					where f.competition_season_id = gc.competition_season_id
						and (f.home_club_id = ${clubId} or f.away_club_id = ${clubId})
				)`,
	);
	return new Set(rows.map((r) => r.competition_season_id));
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

/**
 * Squad of every club of the career's world with its attributes on the career-wide scale, as
 * stored now (loadGameSquads: one club per player, overall descending); transfer windows move
 * players and the season end develops them. AppError `careerAttributesMissing` without stored rows.
 */
export async function loadWorldSquads(
	db: DbOrTx,
	gameId: number,
): Promise<Map<number, PlayerAttributes[]>> {
	return loadGameSquads(db, gameId);
}

export type CareerListItem = {
	gameId: number;
	coachName: string;
	/** Null while the human is unemployed (then `leagueName` is empty and `leagueApiId` null). */
	clubId: number | null;
	clubName: string | null;
	/** Name from the database; the UI translates `leagueApiId` (career.league.<id>) first. */
	leagueName: string;
	leagueApiId: number | null;
	seasonNo: number;
	/**
	 * The human's league round at the game's world step, the play-offs or the season end; while he is
	 * unemployed those of the league of his last club.
	 */
	stage: CareerStage;
	createdAt: Date;
};

/** Saved careers, newest first: the human's seat, club and league in the current season. */
export async function loadCareerList(db: DbOrTx): Promise<CareerListItem[]> {
	const rows = await db.execute<{
		game_id: number;
		coach_name: string;
		club_id: number | null;
		club_name: string | null;
		league_name: string | null;
		league_api_id: number | null;
		total_rounds: number | null;
		season_no: number;
		current_round: number;
		cups: number[];
		created_at: Date | string;
	}>(
		sql`select g.id as game_id, h.name as coach_name, h.club_id, c.name as club_name, l.name as league_name,
				l.league_api_id, l.total_rounds, g.season_no, g.current_round, g.created_at,
				-- The cups of the season; a competition is created with its first round.
				array(
					select cs.league_api_id from dugout_game_competition gc
					join dugout_competition_season cs on cs.id = gc.competition_season_id
					where gc.game_id = g.id and gc.season_no = g.season_no and gc.stage = 'cup'
				) as cups
			from dugout_game g
			-- The human's current club; none while he is unemployed (the career stays listed).
			join dugout_game_coach h on h.game_id = g.id and h.is_human
			left join dugout_club c on c.id = h.club_id
			-- His club, unemployed: his last one (as loadHumanCountry).
			cross join lateral (
				select coalesce(h.club_id, (
					select s.club_id from dugout_game_coach_spell s
					where s.game_id = h.game_id and s.coach_id = h.id
					order by s.from_season desc, s.from_position desc
					limit 1)) as club_id
			) v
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
							and (f.home_club_id = v.club_id or f.away_club_id = v.club_id)
					)
				order by gc.tier, gc.competition_season_id limit 1
			) l on true
			order by g.created_at desc, g.id desc`,
	);
	return rows.map((r) => ({
		gameId: r.game_id,
		coachName: r.coach_name,
		clubId: r.club_id,
		clubName: r.club_name,
		leagueName: r.club_id === null ? "" : (r.league_name ?? ""),
		leagueApiId: r.club_id === null ? null : r.league_api_id,
		seasonNo: r.season_no,
		stage: careerStageOf(
			r.current_round,
			r.total_rounds,
			r.league_api_id === null
				? START_COUNTRY
				: careerLeagueOf(r.league_api_id).country,
			new Set(r.cups.map(cupIdOf)),
		),
		createdAt: new Date(r.created_at),
	}));
}

type SeasonClub = Awaited<ReturnType<typeof loadSeasonClubs>>[number];

export type WorldClubs = (WorldCompetition & {
	name: string;
	clubs: (SeasonClub & {
		coach: {
			name: string;
			formation: string;
			nationality: string | null;
			birthDate: string | null;
		} | null;
	})[];
})[];

/**
 * The world a new career would play, each competition with its clubs (alphabetical) and their
 * global coach, and the competition season of the European pool; `worldNotLoaded` when a world
 * league has no playable version or the pool is not loaded. `countries` narrows the world to their
 * leagues, without the pool (test hook of createCareer).
 */
export async function loadWorldClubs(
	db: Db,
	countries?: readonly CareerCountry[],
): Promise<
	| { ok: true; world: WorldClubs; poolSeasonId: number | null }
	| { ok: false; error: AppErrorData }
> {
	const aggregates = await loadLeagueAggregates(db);
	const poolSeasonId = countries ? null : await loadPoolSeason(db);
	const built = buildWorld(
		aggregates,
		countries,
		countries || poolSeasonId !== null ? [] : [EUROPE_POOL.leagueApiId],
	);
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
						nationality: coach.nationality,
						birthDate: coach.birthDate,
					})
					.from(coach)
					.where(inArray(coach.clubId, clubIds))
			: [];
	const coachOf = new Map(coaches.map((c) => [c.clubId, c]));
	return {
		ok: true,
		poolSeasonId,
		world: withClubs.map((c) => ({
			...c,
			clubs: c.clubs.map((k) => {
				const found = coachOf.get(k.clubId);
				return {
					...k,
					coach: found
						? {
								name: found.name,
								formation: found.formation,
								nationality: found.nationality,
								birthDate: found.birthDate,
							}
						: null,
				};
			}),
		})),
	};
}

/**
 * Creates a career in one transaction: the game, the world of season 1 (game_competition, the
 * European pool with a row of stage "pool" and nothing else but its players), a
 * coaching seat for every club of the world, the human's at `clubId` (a club of tiers 1-4 of any
 * country) or at a random club of the lowest league of `country`, without both of a random country
 * (pickStartClub; a random club comes with a start swap), the attributes of the world's players
 * (dugout_game_player_attributes), the seats' start points and ranking, their goals of season 1 and
 * its Community Shield (the career starts there, seasonStartOf).
 * `clubNotInWorld` for a club outside those tiers or a country outside the world,
 * `worldSquadTooSmall` when a club of the world keeps fewer than 11 players after the world's player
 * assignment.
 */
export async function createCareer(
	db: Db,
	input: {
		clubId?: number;
		/** The country of the random club; ignored with `clubId`. */
		country?: CareerCountry;
		coach: { name: string; nationality: string; birthDate: string };
		rng: () => number;
		/**
		 * Test hook (career:smoke --countries, never passed by the routers): the career has only the
		 * leagues of these countries, START_COUNTRY among them, and no European pool.
		 */
		countries?: readonly CareerCountry[];
	} & SuperCupHook,
): Promise<
	| { ok: true; gameId: number; clubId: number; startSwaps: boolean }
	| { ok: false; error: AppErrorData }
> {
	const loaded = await loadWorldClubs(db, input.countries);
	if (!loaded.ok) return loaded;
	const { world, poolSeasonId } = loaded;
	// The source keys tell the reserve teams, which are never drawn.
	const startTierClubs = world
		.filter((c) => c.tier === START_TIER)
		.flatMap((c) => c.clubs.map((k) => k.clubId));
	const keys =
		input.clubId === undefined && startTierClubs.length > 0
			? await db
					.select({ id: club.id, sourceKey: club.sourceKey })
					.from(club)
					.where(inArray(club.id, startTierClubs))
			: [];
	const picked = pickStartClub({
		world,
		sourceKeys: new Map(keys.map((k) => [k.id, k.sourceKey])),
		clubId: input.clubId,
		country: input.country,
		rng: input.rng,
	});
	if (!picked) return { ok: false, error: appError("clubNotInWorld") };
	const { clubId, swapCandidates } = picked;
	const seats = coachSeats(
		world.flatMap((c) => c.clubs.map((k) => k.clubId)),
		world.flatMap((c) =>
			c.clubs.flatMap((k) =>
				k.coach ? [{ clubId: k.clubId, ...k.coach }] : [],
			),
		),
		clubId,
		input.coach,
	);
	const start = seasonStartOf(input);
	let gameId: number | null;
	try {
		gameId = await db.transaction(async (tx) => {
			const [created] = await tx
				.insert(game)
				.values({ currentRound: start })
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
			if (poolSeasonId !== null) {
				await tx.insert(gameCompetition).values({
					gameId: created.id,
					seasonNo: 1,
					tier: EUROPE_POOL.tier,
					competitionSeasonId: poolSeasonId,
					stage: "pool",
				});
			}
			const coaches = await tx
				.insert(gameCoach)
				.values(seats.map((s) => ({ gameId: created.id, ...s })))
				.returning({ id: gameCoach.id, clubId: gameCoach.clubId });
			// Every coach starts a spell at his club with the career.
			await tx.insert(gameCoachSpell).values(
				coaches.flatMap((h) =>
					h.clubId === null
						? []
						: [
								{
									gameId: created.id,
									coachId: h.id,
									clubId: h.clubId,
									fromSeason: 1,
									fromPosition: start,
								},
							],
				),
			);
			// The world's attributes, stored once. Every club of the world keeps >= 11 players after
			// the world's player assignment, or the career would fail at its first start;
			// worldSquadTooSmall rolls the creation back.
			await snapshotWorldAttributes(tx, created.id);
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
			if (swapCandidates !== null) {
				await tx.insert(gameStartSwap).values(
					Array.from({ length: START_SWAPS }, (_, i) => ({
						gameId: created.id,
						swapNo: i + 1,
						candidates: swapCandidates,
					})),
				);
			}
			await createSeasonOpener(tx, created.id, 1, start);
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
	return { ok: true, gameId, clubId, startSwaps: swapCandidates !== null };
}
