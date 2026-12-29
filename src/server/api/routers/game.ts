import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
	ATTRIBUTE_IDS,
	type AttributeId,
	type PlayerAttributeValues,
} from "~/engine/attributes";
import { CAREER_COUNTRIES, careerLeagueOf } from "~/engine/career-leagues";
import { isCupId } from "~/engine/cups";
import { TRAINING_AREAS } from "~/engine/paid-training";
import type { TrainingArea } from "~/engine/player-development";
import { bestElevenFor, teamRatings } from "~/engine/tactics";
import { type CupId, SEASON_START_POSITION } from "~/engine/world-calendar";
import { isKnownNationality } from "~/i18n/nationality";
import type { Db, Tx } from "~/import/api-football/load";
import {
	appTRPCError,
	createTRPCRouter,
	publicProcedure,
} from "~/server/api/trpc";
import { AppError, appError, isAppError } from "~/server/app-error";
import { game, gameCoach, gameLineup } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { isFormation } from "~/server/engine-input/coaches";
import { allTimeTables, loadLeagueSeasonRecords } from "~/server/game/all-time";
import { loadClubDashboard } from "~/server/game/club-dashboard";
import { loadCoachDashboard } from "~/server/game/coach-dashboard";
import {
	finalClubGoals,
	loadClubMoves,
	loadPlayerGoal,
	loadPlayerGoals,
} from "~/server/game/coach-goals";
import { loadCoachWindows } from "~/server/game/coach-history";
import {
	countPendingOffers,
	decideOffers,
	loadPendingOffers,
} from "~/server/game/coach-offers";
import {
	COACH_AGE_MAX,
	COACH_AGE_MIN,
	humanCoachProfile,
} from "~/server/game/coach-profile";
import { loadRanking } from "~/server/game/coach-ranking";
import {
	loadCupFinals,
	loadCupGoals,
	loadCupMatches,
	loadRevealPosition,
} from "~/server/game/cup";
import { loadPendingDraws, markDrawSeen } from "~/server/game/cup-draw-seen";
import { buildCupRecords, loadCupTies } from "~/server/game/cup-records";
import {
	buildCupScreen,
	chosenCup,
	cupCountries,
	cupsInOrder,
	cupTabs,
} from "~/server/game/cup-screen";
import {
	loadBirthDates,
	loadDevelopment,
	seasonYearOf,
} from "~/server/game/development";
import { withPotentialStars } from "~/server/game/generations";
import {
	countUnread,
	loadInbox,
	markAllRead,
	markRead,
} from "~/server/game/inbox";
import { zonesFor } from "~/server/game/league-zones";
import {
	aiProposal,
	FORMATION_IDS,
	loadCareerMinutes,
	loadClubSquad,
	STYLE_IDS,
	sortSquad,
	squadForRound,
	unavailablePlayers,
	validateAvailability,
	validateLineup,
	withCareerMinutes,
} from "~/server/game/lineup";
import {
	createCareer,
	loadCareer,
	loadCareerCountries,
	loadCareerList,
	loadWorldClubs,
} from "~/server/game/load-career";
import {
	loadRoundScreenInput,
	loadSeasonClubs,
} from "~/server/game/load-round-screen";
import {
	loadCompletedResults,
	loadHumanLeagues,
	loadSeasonGame,
	loadSeasonGoals,
	loadSeasonRatings,
	loadSeasonResults,
} from "~/server/game/load-season";
import {
	loadPlayoffFinals,
	loadSeasonOutcome,
} from "~/server/game/load-transition";
import { loadNationalities } from "~/server/game/nationalities";
import {
	loadSeasonTrainingGains,
	loadTrainingView,
	payTrainingInTx,
} from "~/server/game/paid-training";
import { loadPlayerDashboard } from "~/server/game/player-dashboard";
import { filterRankingByTier, rankingSummary } from "~/server/game/ranking";
import { buildRoundScreen } from "~/server/game/round-screen";
import { startSeason } from "~/server/game/season-start";
import {
	completedBefore,
	completedSeasons,
	gameHistory,
	historyMove,
	seasonOverview,
	seasonSummary,
	seasonTransition,
} from "~/server/game/season-summary";
import { buildStandings } from "~/server/game/standings";
import {
	finishStartSwaps,
	loadStartSwap,
	pickStartSwap,
	skipStartSwap,
	startSwapsLeft,
} from "~/server/game/start-swap";
import { nextYellowBan } from "~/server/game/sub-hints";
import {
	isTrainingFocus,
	loadTrainingFocus,
	saveTrainingFocus,
} from "~/server/game/training";
import {
	groupTransferWindows,
	loadTransfers,
} from "~/server/game/transfer-history";
import { transitionSeed } from "~/server/game/transition";
import {
	assertFormationFree,
	buyPlayerInTx,
	keepPlayerInTx,
	loadOpenWindow,
	loadTransferMarket,
	sellPlayerInTx,
} from "~/server/game/user-transfers";
import { POOL_TIER } from "~/server/game/world";

const gameNotFound = () => appTRPCError("NOT_FOUND", appError("gameNotFound"));
const MAX_INT = 2147483647;
const id = z.number().int().positive().max(MAX_INT);
const gameId = id;
/** A position of the season (CALENDAR), from SEASON_START_POSITION on. */
const position = z.number().int().min(SEASON_START_POSITION).max(MAX_INT);
const formationInput = z.enum(FORMATION_IDS);
const styleInput = z.enum(STYLE_IDS);
const bench = z.array(id).max(9);
const cupId = z.custom<CupId>((v) => typeof v === "number" && isCupId(v));
const trainingArea = z.enum(
	TRAINING_AREAS as [TrainingArea, ...TrainingArea[]],
);

const MAX_COACH_NAME = 30;

/** The 18 attributes without the hidden class. */
function visibleValues(
	values: PlayerAttributeValues,
): Record<AttributeId, number> {
	return Object.fromEntries(
		ATTRIBUTE_IDS.map((id) => [id, values[id]]),
	) as Record<AttributeId, number>;
}

/** NOT_FOUND `gameNotFound` for an unknown game. */
async function requireGame(db: Db, gameId: number): Promise<void> {
	const rows = await db
		.select({ id: game.id })
		.from(game)
		.where(eq(game.id, gameId));
	if (rows.length === 0) throw gameNotFound();
}

/**
 * The human's club squad (loadClubSquad); NOT_FOUND `gameNotFound` for an unknown game or an empty
 * squad, BAD_REQUEST `unemployed` while the human has no club.
 */
async function clubSquadOf(
	db: DbOrTx,
	gameId: number,
): Promise<NonNullable<Awaited<ReturnType<typeof loadClubSquad>>>> {
	let data: Awaited<ReturnType<typeof loadClubSquad>>;
	try {
		data = await loadClubSquad(db, gameId);
	} catch (e) {
		if (isAppError(e, "unemployed")) {
			throw appTRPCError("BAD_REQUEST", e.toData());
		}
		throw e;
	}
	if (!data) throw gameNotFound();
	return data;
}

/** Position a trade was decided at and the points the user saw (exact: JSON keeps a double). */
const tradeInput = { gameId, seasonNo: id, round: position, playerId: id };
const seenPoints = z.number().finite().nonnegative();

/** Runs a trade in a transaction; `gameNotFound` becomes NOT_FOUND, any other AppError BAD_REQUEST. */
async function tradeAction<T>(db: Db, run: (tx: Tx) => Promise<T>): Promise<T> {
	try {
		return await db.transaction(run);
	} catch (e) {
		if (e instanceof AppError) {
			throw e.code === "gameNotFound"
				? gameNotFound()
				: appTRPCError("BAD_REQUEST", e.toData());
		}
		throw e;
	}
}

/** Runs a swap decision; an AppError `startSwapInvalid` becomes BAD_REQUEST. */
async function startSwapAction(run: () => Promise<void>): Promise<void> {
	try {
		await run();
	} catch (e) {
		if (e instanceof AppError && e.code === "startSwapInvalid") {
			throw appTRPCError("BAD_REQUEST", e.toData());
		}
		throw e;
	}
}

export const gameRouter = createTRPCRouter({
	/**
	 * The leagues of tiers 1-4 of every country (order of the registry), whose clubs a career can
	 * start at, with the clubs and their coaches; worldNotLoaded otherwise.
	 */
	worldClubs: publicProcedure.query(async ({ ctx }) => {
		const loaded = await loadWorldClubs(ctx.db);
		if (!loaded.ok) throw appTRPCError("NOT_FOUND", loaded.error);
		return loaded.world.filter((c) => c.tier < POOL_TIER);
	}),

	/**
	 * Creates a career at the club `clubId`, or at a random club of the lowest league of `country`,
	 * without both of a random country (never both given); an empty first and/or last name is drawn
	 * from a name pool of the coach's nationality; `age` is the coach's age in season 1.
	 */
	create: publicProcedure
		.input(
			z
				.object({
					clubId: id.optional(),
					country: z.enum(CAREER_COUNTRIES).optional(),
					firstName: z.string().trim().max(MAX_COACH_NAME).optional(),
					lastName: z.string().trim().max(MAX_COACH_NAME).optional(),
					nationality: z.string().refine(isKnownNationality),
					age: z.number().int().min(COACH_AGE_MIN).max(COACH_AGE_MAX),
				})
				.refine((x) => x.clubId === undefined || x.country === undefined),
		)
		.mutation(async ({ ctx, input }) => {
			const created = await createCareer(ctx.db, {
				clubId: input.clubId,
				country: input.country,
				coach: humanCoachProfile(input, Math.random, seasonYearOf(1)),
				rng: Math.random,
			});
			if (!created.ok) {
				const status =
					created.error.code === "worldNotLoaded" ||
					created.error.code === "worldSquadTooSmall"
						? "NOT_FOUND"
						: created.error.code === "clubNotInWorld"
							? "BAD_REQUEST"
							: "INTERNAL_SERVER_ERROR";
				throw appTRPCError(status, created.error);
			}
			return { gameId: created.gameId, startSwaps: created.startSwaps };
		}),

	list: publicProcedure.query(({ ctx }) => loadCareerList(ctx.db)),

	/** The countries of the career's leagues (the tier names depend on it); [] for an unknown game. */
	countries: publicProcedure
		.input(z.object({ gameId }))
		.query(({ ctx, input }) => loadCareerCountries(ctx.db, input.gameId)),

	/** The start swap to decide next (`open: false` when none); NOT_FOUND `gameNotFound`. */
	startSwap: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			await requireGame(ctx.db, input.gameId);
			return loadStartSwap(ctx.db, input.gameId);
		}),

	/** Picks a candidate of the current swap; BAD_REQUEST `startSwapInvalid`. */
	startSwapPick: publicProcedure
		.input(
			z.object({
				gameId,
				swapNo: z.number().int().min(1).max(3),
				playerId: id,
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await requireGame(ctx.db, input.gameId);
			await startSwapAction(() =>
				pickStartSwap(ctx.db, input.gameId, input.swapNo, input.playerId),
			);
			return { gameId: input.gameId };
		}),

	/** Skips the current swap; BAD_REQUEST `startSwapInvalid`. */
	startSwapSkip: publicProcedure
		.input(z.object({ gameId, swapNo: z.number().int().min(1).max(3) }))
		.mutation(async ({ ctx, input }) => {
			await requireGame(ctx.db, input.gameId);
			await startSwapAction(() =>
				skipStartSwap(ctx.db, input.gameId, input.swapNo),
			);
			return { gameId: input.gameId };
		}),

	/** Skips every pending swap. */
	startSwapFinish: publicProcedure
		.input(z.object({ gameId }))
		.mutation(async ({ ctx, input }) => {
			await requireGame(ctx.db, input.gameId);
			await finishStartSwaps(ctx.db, input.gameId);
			return { gameId: input.gameId };
		}),

	/**
	 * The human's pending job offers of a coach window (best tier first) and whether he holds a
	 * club (declining all needs one). Does not need the career to have a club. NOT_FOUND `gameNotFound`.
	 */
	offers: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			await requireGame(ctx.db, input.gameId);
			return loadPendingOffers(ctx.db, input.gameId);
		}),

	/**
	 * Accepts one offer (`accept`: its club) or declines all (`declineAll`, only with a club); the
	 * window is completed in one transaction. BAD_REQUEST `offerNotFound` / `offerRequired`;
	 * NOT_FOUND `gameNotFound`.
	 */
	decideOffers: publicProcedure
		.input(
			z
				.object({
					gameId,
					accept: id.optional(),
					declineAll: z.literal(true).optional(),
				})
				.refine(
					(x) => (x.accept === undefined) !== (x.declineAll === undefined),
				),
		)
		.mutation(async ({ ctx, input }) => {
			try {
				const decision = await ctx.db.transaction((tx) =>
					decideOffers(
						tx,
						input.gameId,
						input.accept !== undefined
							? { accept: input.accept }
							: { declineAll: true },
					),
				);
				return { gameId: input.gameId, ...decision };
			} catch (e) {
				if (e instanceof AppError) {
					throw e.code === "gameNotFound"
						? gameNotFound()
						: appTRPCError("BAD_REQUEST", e.toData());
				}
				throw e;
			}
		}),

	/** Deletes a saved game; its results, goals, lineup, player states and live match cascade. */
	delete: publicProcedure
		.input(z.object({ gameId }))
		.mutation(async ({ ctx, input }) => {
			const deleted = await ctx.db
				.delete(game)
				.where(eq(game.id, input.gameId))
				.returning({ id: game.id });
			if (deleted.length === 0) {
				throw gameNotFound();
			}
			return { gameId: input.gameId };
		}),

	/**
	 * The round screen; `competitionSeasonId` shows another league of the game's world in the
	 * table and the last results (`competitionNotInWorld` for a competition outside it).
	 * `ranking` is the user's part of the coach ranking, null before the game has start points.
	 * `goal` is the user's board objective of the current season (evaluated from CALENDAR.SEASON_END_POSITION), null
	 * without one.
	 */
	roundScreen: publicProcedure
		.input(z.object({ gameId, competitionSeasonId: id.optional() }))
		.query(async ({ ctx, input }) => {
			const loaded = await loadRoundScreenInput(
				ctx.db,
				input.gameId,
				input.competitionSeasonId,
			);
			if (!loaded.ok) {
				throw loaded.error.code === "gameNotFound"
					? gameNotFound()
					: appTRPCError("BAD_REQUEST", loaded.error);
			}
			const ranking = await loadRanking(ctx.db, input.gameId);
			return {
				...buildRoundScreen(loaded.input),
				ranking: ranking ? rankingSummary(ranking) : null,
				goal: await loadPlayerGoal(ctx.db, input.gameId, loaded.input.seasonNo),
				startSwapsLeft: await startSwapsLeft(ctx.db, input.gameId),
				/** Whether the user has a club, and his offers waiting for a decision. */
				employment: {
					employed: loaded.input.clubId !== null,
					pendingOffers: await countPendingOffers(ctx.db, input.gameId),
				},
				/** The transfer window open for the user; null = closed, or he has no club. */
				transferWindow: await loadOpenWindow(ctx.db, input.gameId),
			};
		}),

	/**
	 * The inbox of the game, newest first. NOT_FOUND `gameNotFound` for an unknown game.
	 */
	inbox: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			if (!(await loadCareer(ctx.db, input.gameId))) throw gameNotFound();
			return {
				messages: await loadInbox(ctx.db, input.gameId),
			};
		}),

	/** Every coach window of the career, newest first. NOT_FOUND `gameNotFound` for an unknown game. */
	coachWindows: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			if (!(await loadCareer(ctx.db, input.gameId))) throw gameNotFound();
			return { windows: await loadCoachWindows(ctx.db, input.gameId) };
		}),

	/**
	 * Every transfer window of the career with a move, newest first. NOT_FOUND `gameNotFound` for an
	 * unknown game.
	 */
	transfers: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			if (!(await loadCareer(ctx.db, input.gameId))) throw gameNotFound();
			return {
				windows: groupTransferWindows(
					await loadTransfers(ctx.db, input.gameId),
				),
			};
		}),

	/**
	 * The user's transfer market while his window is open: requests of his players to leave, players
	 * for sale, his squad with the interested clubs, and why he cannot trade now (`block`). NOT_FOUND
	 * `gameNotFound`.
	 */
	transferMarket: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			const view = await loadTransferMarket(ctx.db, input.gameId);
			if (!view) throw gameNotFound();
			return view;
		}),

	/**
	 * Buys a player for the `price` seen at (`seasonNo`, `round`). BAD_REQUEST `roundMoved`,
	 * `offersPending`, `matchInProgress`, `unemployed`, `transferWindowClosed`,
	 * `transferRequestsPending`, `transferLimit`, `transferSquadBounds`, `transferNotPossible`,
	 * `transferTermsChanged`, `transferTooExpensive`; NOT_FOUND `gameNotFound`.
	 */
	buyPlayer: publicProcedure
		.input(z.object({ ...tradeInput, price: seenPoints }))
		.mutation(({ ctx, input }) =>
			tradeAction(ctx.db, (tx) =>
				buyPlayerInTx(
					tx,
					input.gameId,
					{ seasonNo: input.seasonNo, round: input.round },
					{ playerId: input.playerId, price: input.price },
				),
			),
		),

	/**
	 * Sells a player to `clubId` for the `income` seen, also the first player who asks to leave.
	 * Errors as buyPlayer without `transferTooExpensive`.
	 */
	sellPlayer: publicProcedure
		.input(z.object({ ...tradeInput, clubId: id, income: seenPoints }))
		.mutation(({ ctx, input }) =>
			tradeAction(ctx.db, (tx) =>
				sellPlayerInTx(
					tx,
					input.gameId,
					{ seasonNo: input.seasonNo, round: input.round },
					{
						playerId: input.playerId,
						clubId: input.clubId,
						income: input.income,
					},
				),
			),
		),

	/**
	 * Pays the `cost` seen to keep the first player who asks to leave. Errors as buyPlayer without
	 * `transferLimit` and `transferSquadBounds`.
	 */
	keepPlayer: publicProcedure
		.input(z.object({ ...tradeInput, cost: seenPoints }))
		.mutation(({ ctx, input }) =>
			tradeAction(ctx.db, (tx) =>
				keepPlayerInTx(
					tx,
					input.gameId,
					{ seasonNo: input.seasonNo, round: input.round },
					{ playerId: input.playerId, cost: input.cost },
				),
			),
		),

	/** Cup records of the career (upsets, furthest runs per tier). NOT_FOUND `gameNotFound`. */
	records: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			const career = await loadCareer(ctx.db, input.gameId);
			if (!career) throw gameNotFound();
			return buildCupRecords(
				await loadCupTies(ctx.db, input.gameId),
				career.human.coachId,
			);
		}),

	inboxUnread: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			if (!(await loadCareer(ctx.db, input.gameId))) throw gameNotFound();
			return { count: await countUnread(ctx.db, input.gameId) };
		}),

	readMessage: publicProcedure
		.input(z.object({ gameId, messageId: id }))
		.mutation(async ({ ctx, input }) => {
			if (!(await loadCareer(ctx.db, input.gameId))) throw gameNotFound();
			await markRead(ctx.db, input.gameId, input.messageId);
			return { ok: true as const };
		}),

	readAllMessages: publicProcedure
		.input(z.object({ gameId }))
		.mutation(async ({ ctx, input }) => {
			if (!(await loadCareer(ctx.db, input.gameId))) throw gameNotFound();
			await markAllRead(ctx.db, input.gameId);
			return { ok: true as const };
		}),

	/**
	 * The user saw the draw of a cup round of the current season to its end, or skipped it: from now on
	 * the screens show its pairs. A repeat and a round without a delivered draw message change nothing;
	 * the message stays unread. NOT_FOUND `gameNotFound` for an unknown game.
	 */
	markDrawSeen: publicProcedure
		.input(z.object({ gameId, cup: cupId, round: id }))
		.mutation(async ({ ctx, input }) => {
			await requireGame(ctx.db, input.gameId);
			await markDrawSeen(ctx.db, input.gameId, input.cup, input.round);
			return { ok: true as const };
		}),

	/**
	 * The cup screen of one cup (`cup`, default the cup of the user's country with the nearest round,
	 * also for a cup of a country the career does not have): revealed rounds
	 * with results, the user's cup matches, the season's cup scorers and the winners of past finals,
	 * plus the cups of the career by country (`countries`), the user's country first: each cup with its
	 * availability and the cup to open with the country. NOT_FOUND `gameNotFound` for an unknown game.
	 */
	cup: publicProcedure
		.input(
			z.object({
				gameId,
				cup: cupId.optional(),
			}),
		)
		.query(async ({ ctx, input }) => {
			const career = await loadCareer(ctx.db, input.gameId);
			if (!career) {
				throw gameNotFound();
			}
			const { seasonNo } = career;
			const { country } = careerLeagueOf(career.human.leagueApiId);
			const tabs = cupTabs(
				country,
				new Set(
					career.competitions.map((c) => careerLeagueOf(c.leagueApiId).country),
				),
			);
			const inSeason = new Set(
				career.cup.map((c) => c.leagueApiId).filter(isCupId),
			);
			const cup = chosenCup(input.cup, tabs, career.step, country, inSeason);
			const [matches, goals, finals, reveal, pendingDraws] = await Promise.all([
				loadCupMatches(ctx.db, input.gameId, seasonNo, cup),
				loadCupGoals(ctx.db, input.gameId, seasonNo, cup),
				loadCupFinals(ctx.db, input.gameId, undefined, cup),
				loadRevealPosition(ctx.db, input.gameId),
				loadPendingDraws(ctx.db, input.gameId),
			]);
			return {
				...buildCupScreen({
					cup,
					seasonNo,
					clubId: career.human.clubId,
					revealPosition: reveal?.position ?? career.step,
					pendingDraws,
					matches,
					goals,
					finals,
				}),
				countries: cupCountries(tabs, career.step, country, inSeason),
			};
		}),

	/**
	 * The coach ranking of the game's world by place, `tier` = only the coaches of one level (0 = no club; the
	 * places stay global); empty before the game has start points.
	 */
	ranking: publicProcedure
		.input(
			z.object({ gameId, tier: z.number().int().min(0).max(5).optional() }),
		)
		.query(async ({ ctx, input }) => {
			const ranking = await loadRanking(ctx.db, input.gameId);
			if (!ranking) {
				throw gameNotFound();
			}
			// An unemployed coach (no club) belongs to no level: tier 0 lists exactly them.
			return filterRankingByTier(ranking.rows, input.tier);
		}),

	/**
	 * The dashboard of one coach of the game (AI or the user's): status, ranking, records, best
	 * players, seasons and achievements. NOT_FOUND `gameNotFound` for a coach outside the game (or no
	 * such game).
	 */
	coach: publicProcedure
		.input(z.object({ gameId, coachId: id }))
		.query(async ({ ctx, input }) => {
			const dashboard = await loadCoachDashboard(
				ctx.db,
				input.gameId,
				input.coachId,
			);
			if (!dashboard) {
				throw gameNotFound();
			}
			return dashboard;
		}),

	/**
	 * The dashboard of a club of the game: header with coach and strength, table place and form,
	 * fixtures and results of the current season, squad, leaders and season history. NOT_FOUND
	 * `gameNotFound` for a club without a coach seat in the game (or no such game).
	 */
	club: publicProcedure
		.input(z.object({ gameId, clubId: id }))
		.query(async ({ ctx, input }) => {
			const dashboard = await loadClubDashboard(
				ctx.db,
				input.gameId,
				input.clubId,
			);
			if (!dashboard) {
				throw gameNotFound();
			}
			return dashboard;
		}),

	/**
	 * Dashboard of a player of the game: header, status, attributes, season statistics, last 10
	 * matches and season history. NOT_FOUND `gameNotFound` for a player without stored attributes
	 * in that game (or no such game).
	 */
	player: publicProcedure
		.input(z.object({ gameId, playerId: id }))
		.query(async ({ ctx, input }) => {
			const dashboard = await loadPlayerDashboard(
				ctx.db,
				input.gameId,
				input.playerId,
			);
			if (!dashboard) {
				throw gameNotFound();
			}
			return dashboard;
		}),

	/**
	 * Starts the season after the finished season `seasonNo` (CALENDAR.SEASON_END_POSITION): the leagues after promotion
	 * and relegation with new schedules, all in one transaction. BAD_REQUEST `roundMoved` when the
	 * game is not at the end of that season (also on a repeated call).
	 */
	startSeason: publicProcedure
		.input(z.object({ gameId, seasonNo: id }))
		.mutation(async ({ ctx, input }) => {
			try {
				return await startSeason(ctx.db, input.gameId, input.seasonNo);
			} catch (e) {
				if (e instanceof AppError) {
					throw e.code === "gameNotFound"
						? gameNotFound()
						: appTRPCError("BAD_REQUEST", e.toData());
				}
				throw e;
			}
		}),

	/**
	 * Summary of a completed season (the current one from CALENDAR.SEASON_END_POSITION): the user's league, and for the
	 * whole world the final tables, the promotions and relegations (`moves`) and the play-offs, with
	 * `overview` = champions, moves per league and the user's league of the next season, and
	 * `goal` = the user's board objective of that season with its evaluation (null without one),
	 * `cup` = the League Cup winner and final (null without a played final).
	 */
	season: publicProcedure
		.input(z.object({ gameId, seasonNo: id }))
		.query(async ({ ctx, input }) => {
			const current = await loadSeasonGame(ctx.db, input.gameId);
			if (!current) {
				throw gameNotFound();
			}
			// Only completed seasons: a running one is not, later ones do not exist.
			if (input.seasonNo >= completedBefore(current)) {
				throw appTRPCError("NOT_FOUND", appError("seasonNotCompleted"));
			}
			// The human's league in that season (game_competition of the season).
			const g = await loadSeasonGame(ctx.db, input.gameId, input.seasonNo);
			if (!g) {
				throw appTRPCError("NOT_FOUND", appError("seasonNotCompleted"));
			}
			const results = await loadSeasonResults(
				ctx.db,
				input.gameId,
				input.seasonNo,
				g.competitionSeasonId,
			);
			const goals = await loadSeasonGoals(
				ctx.db,
				input.gameId,
				input.seasonNo,
				g.competitionSeasonId,
			);
			const ratings = await loadSeasonRatings(
				ctx.db,
				input.gameId,
				input.seasonNo,
				g.competitionSeasonId,
			);
			const cupFinals = await loadCupFinals(
				ctx.db,
				input.gameId,
				input.seasonNo,
			);
			const cupOrder = cupsInOrder(careerLeagueOf(g.leagueApiId).country);
			cupFinals.sort(
				(a, b) => cupOrder.indexOf(a.cup) - cupOrder.indexOf(b.cup),
			);
			const summary = seasonSummary({
				seasonNo: input.seasonNo,
				clubs: g.clubs,
				results,
				userClubId: g.clubId,
				cupFinals,
			});
			// Finished season: no nextFixtures, so no "?" in the form.
			const standings = buildStandings({
				clubs: g.clubs,
				fixtures: results,
				results,
				goals,
				ratings,
			});
			const transition = seasonTransition(
				await loadSeasonOutcome(ctx.db, input.gameId, input.seasonNo),
				transitionSeed(input.gameId, input.seasonNo),
			);
			return {
				...summary,
				...transition,
				overview: seasonOverview(transition, g.clubId, g.leagueApiId),
				leagueApiId: g.leagueApiId,
				standings,
				zones: zonesFor(g.leagueApiId, g.clubs.length),
				userClubId: g.clubId,
				goal: await loadPlayerGoal(ctx.db, input.gameId, input.seasonNo),
			};
		}),

	history: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			const g = await loadSeasonGame(ctx.db, input.gameId);
			if (!g) {
				throw gameNotFound();
			}
			// Each completed season in the human's league of that season.
			const before = completedBefore(g);
			const leagues = await loadHumanLeagues(ctx.db, input.gameId);
			const rows = await loadCompletedResults(
				ctx.db,
				input.gameId,
				before,
				leagues,
			);
			const finals = await loadPlayoffFinals(ctx.db, input.gameId);
			const clubsOf = new Map(
				await Promise.all(
					[...new Set(leagues.map((l) => l.competitionSeasonId))].map(
						async (cs) => [cs, await loadSeasonClubs(ctx.db, cs)] as const,
					),
				),
			);
			const leagueOf = new Map(leagues.map((l) => [l.seasonNo, l]));
			const goals = await loadPlayerGoals(ctx.db, input.gameId);
			// The goal of the club he finished the season with, not of one he left in the winter.
			const goalOf = finalClubGoals(goals, leagues);
			// Of the same club, also when another coach finished the season with it.
			const moveOf = await loadClubMoves(ctx.db, input.gameId, leagues);
			const history = gameHistory({
				clubs: g.clubs,
				seasons: completedSeasons(rows, before).map((s) => {
					const league = leagueOf.get(s.seasonNo);
					return {
						...s,
						clubs: league ? clubsOf.get(league.competitionSeasonId) : undefined,
						// The user's club of that season (he may have moved since).
						userClubId: league?.clubId,
					};
				}),
				userClubId: g.clubId,
			});
			return {
				/** Of every league with a completed season, in the order of CAREER_LEAGUES. */
				allTime: allTimeTables(
					await loadLeagueSeasonRecords(ctx.db, input.gameId, before),
				),
				/** The user's league: the all-time tables open on it. */
				leagueApiId: g.leagueApiId,
				seasons: history.seasons.map((s) => {
					const leagueApiId =
						leagueOf.get(s.seasonNo)?.leagueApiId ?? g.leagueApiId;
					const clubId = leagueOf.get(s.seasonNo)?.clubId ?? g.clubId;
					return {
						...s,
						leagueApiId,
						/** The user's board objective and its outcome; null without one. */
						goal: goalOf.get(s.seasonNo)?.goal ?? null,
						outcome: goalOf.get(s.seasonNo)?.outcome ?? null,
						/** The club's move after the season; null = unknown (see historyMove). */
						move:
							clubId === null
								? null
								: historyMove({
										seasonNo: s.seasonNo,
										leagueApiId,
										position: s.position,
										clubId,
										finals,
										stored: moveOf.get(s.seasonNo),
									}),
					};
				}),
				userClubId: g.clubId,
			};
		}),

	lineup: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			const data = await clubSquadOf(ctx.db, input.gameId);
			const [saved] = await ctx.db
				.select({
					formation: gameLineup.formation,
					style: gameLineup.style,
					starters: gameLineup.starters,
					bench: gameLineup.bench,
				})
				.from(gameLineup)
				.where(eq(gameLineup.gameId, input.gameId));
			// The human coach's formation: the last one saved (squad screen or a match change).
			const [coach] = await ctx.db
				.select({ formation: gameCoach.formation })
				.from(gameCoach)
				.where(
					and(eq(gameCoach.gameId, input.gameId), eq(gameCoach.isHuman, true)),
				);
			const coachFormation =
				coach && isFormation(coach.formation) ? coach.formation : "4-4-2";
			const round = squadForRound(data.squad, data.states);
			const order = new Map(
				sortSquad(data.squad).map((p, i) => [p.playerId, i]),
			);
			const [seasonRow] = await ctx.db
				.select({ seasonNo: game.seasonNo })
				.from(game)
				.where(eq(game.id, input.gameId));
			const seasonNo = seasonRow?.seasonNo ?? 1;
			// Training gains of the current season per player (tenths), for the squad table.
			const trainingGains = await loadSeasonTrainingGains(
				ctx.db,
				input.gameId,
				seasonNo,
				data.squad.map((p) => p.playerId),
			);
			const nationalities = await loadNationalities(
				ctx.db,
				data.squad.map((p) => p.playerId),
			);
			const birthDates = await loadBirthDates(
				ctx.db,
				input.gameId,
				data.game.clubId,
			);
			return {
				// Base attributes plus `status` (kickoff fitness, injury / ban matches, availability).
				// `values` carries the 18 attributes only: the class stays hidden from the client.
				// The raw potential stays on the server too: only its stars leave it.
				// Import `minutes` are replaced by the minutes played in the career.
				squad: withCareerMinutes(
					withPotentialStars(round.withStatus, birthDates, seasonNo)
						.sort(
							(a, b) =>
								(order.get(a.playerId) ?? 0) - (order.get(b.playerId) ?? 0),
						)
						.map(({ values, ...p }) => ({
							...p,
							status: {
								...p.status,
								// next yellow-ban threshold at the user's coming league round
								yellowBanAt: nextYellowBan(
									p.status.yellowCount,
									data.league.round,
									data.league.totalRounds,
								),
							},
							values: visibleValues(values),
							nationality: nationalities.get(p.playerId) ?? null,
							trainingGains: trainingGains.get(p.playerId) ?? [],
						})),
					await loadCareerMinutes(
						ctx.db,
						input.gameId,
						data.squad.map((p) => p.playerId),
					),
				),
				saved: saved ?? null,
				proposal: aiProposal(round.available, coachFormation),
				// Rating shift of the user's coach (attack and defense), unrounded; 0 before the
				// career has its start points.
				coachEffect: data.coachEffect,
			};
		}),

	/**
	 * The players of the saved lineup who cannot play the coming match (`playerUnavailable`, starters
	 * first): the reason why `match.start` would refuse. Empty without a saved lineup.
	 */
	lineupProblems: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			const data = await clubSquadOf(ctx.db, input.gameId);
			const [saved] = await ctx.db
				.select({ starters: gameLineup.starters, bench: gameLineup.bench })
				.from(gameLineup)
				.where(eq(gameLineup.gameId, input.gameId));
			return {
				problems: saved
					? unavailablePlayers(saved, data.squad, data.states)
					: [],
			};
		}),

	aiLineup: publicProcedure
		.input(z.object({ gameId, formation: formationInput }))
		.query(async ({ ctx, input }) => {
			const data = await clubSquadOf(ctx.db, input.gameId);
			return aiProposal(
				squadForRound(data.squad, data.states).available,
				input.formation,
			);
		}),

	ratings: publicProcedure
		.input(
			z.object({
				gameId,
				formation: formationInput,
				style: styleInput,
				starters: z.array(id).length(11),
			}),
		)
		.query(async ({ ctx, input }) => {
			const data = await clubSquadOf(ctx.db, input.gameId);
			const effective = squadForRound(data.squad, data.states).effective;
			const byId = new Map(effective.map((p) => [p.playerId, p]));
			const slots = bestElevenFor([], input.formation).map((slot, i) => ({
				role: slot.role,
				player: byId.get(input.starters[i] ?? -1) ?? null,
			}));
			const r = teamRatings(slots, {
				formation: input.formation,
				style: input.style,
			});
			const round1 = (x: number) => Math.round(x * 10) / 10;
			return { attack: round1(r.attack), defense: round1(r.defense) };
		}),

	saveLineup: publicProcedure
		.input(
			z.object({
				gameId,
				formation: formationInput,
				style: styleInput,
				starters: z.array(id).max(11),
				bench,
			}),
		)
		.mutation(async ({ ctx, input }) => {
			await ctx.db.transaction(async (tx) => {
				// The game row first (order game, coach, lineup, as a trade): the squad checked is the one
				// the lineup is saved for. An unknown game locks nothing and fails in clubSquadOf.
				await tx.execute(
					sql`select 1 from dugout_game where id = ${input.gameId} for update`,
				);
				try {
					await assertFormationFree(tx, input.gameId, input.formation);
				} catch (e) {
					if (e instanceof AppError) {
						throw appTRPCError("BAD_REQUEST", e.toData());
					}
					throw e;
				}
				const data = await clubSquadOf(tx, input.gameId);
				const checked = validateLineup(
					input,
					new Set(data.squad.map((p) => p.playerId)),
				);
				if (!checked.ok) {
					throw appTRPCError("BAD_REQUEST", checked.error);
				}
				const available = validateAvailability(input, data.squad, data.states);
				if (!available.ok) {
					throw appTRPCError("BAD_REQUEST", available.error);
				}
				const values = {
					formation: input.formation,
					style: input.style,
					starters: input.starters,
					bench: input.bench,
				};
				// The last saved formation is the default of the next match (also after a match).
				await tx
					.update(gameCoach)
					.set({ formation: input.formation })
					.where(
						and(
							eq(gameCoach.gameId, input.gameId),
							eq(gameCoach.isHuman, true),
						),
					);
				await tx
					.insert(gameLineup)
					.values({ gameId: input.gameId, ...values })
					.onConflictDoUpdate({
						target: gameLineup.gameId,
						set: { ...values, updatedAt: sql`now()` },
					});
			});
			return { ok: true as const };
		}),

	/** Development of the user's squad in one season from the history (empty when none). */
	development: publicProcedure
		.input(z.object({ gameId, seasonNo: id }))
		.query(({ ctx, input }) =>
			loadDevelopment(ctx.db, input.gameId, input.seasonNo),
		),

	/** The user's current training focus (TRAINING_FOCUS_IDS). */
	training: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			const focus = await loadTrainingFocus(ctx.db, input.gameId);
			if (focus === null) {
				throw gameNotFound();
			}
			return { focus };
		}),

	/** Sets the training focus stamped on the next league steps; `badTrainingFocus` otherwise. */
	saveTraining: publicProcedure
		.input(z.object({ gameId, focus: z.string().max(40) }))
		.mutation(async ({ ctx, input }) => {
			if (!isTrainingFocus(input.focus)) {
				throw appTRPCError("BAD_REQUEST", appError("badTrainingFocus"));
			}
			if (!(await saveTrainingFocus(ctx.db, input.gameId, input.focus))) {
				throw gameNotFound();
			}
			return { ok: true as const, focus: input.focus };
		}),

	/**
	 * The paid training panel: balance, price, why a session is not possible now (`unavailable`, an
	 * error code), the trainable players per area and the latest session. NOT_FOUND `gameNotFound`.
	 */
	paidTraining: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			const view = await loadTrainingView(ctx.db, input.gameId);
			if (!view) throw gameNotFound();
			return view;
		}),

	/**
	 * Buys a paid session at the position the screen saw (`seasonNo`, `round`) in one transaction and
	 * returns it with names. BAD_REQUEST `roundMoved`, `offersPending`, `matchInProgress`,
	 * `unemployed`, `trainingClosed`, `trainingLimit`, `trainingUsed`, `trainingTooExpensive`, `badTraining`;
	 * NOT_FOUND `gameNotFound`.
	 */
	payTraining: publicProcedure
		.input(
			z.object({
				gameId,
				seasonNo: id,
				round: position,
				choice: z.discriminatedUnion("kind", [
					z.object({ kind: z.literal("team"), area: trainingArea }),
					z.object({
						kind: z.literal("individual"),
						area: trainingArea,
						playerId: id,
					}),
				]),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			try {
				return await ctx.db.transaction((tx) =>
					payTrainingInTx(
						tx,
						input.gameId,
						{ seasonNo: input.seasonNo, round: input.round },
						input.choice,
					),
				);
			} catch (e) {
				if (e instanceof AppError) {
					throw e.code === "gameNotFound"
						? gameNotFound()
						: appTRPCError("BAD_REQUEST", e.toData());
				}
				throw e;
			}
		}),
});
