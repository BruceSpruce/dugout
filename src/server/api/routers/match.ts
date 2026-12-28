import { z } from "zod";

import { EXTRA_TIME_END } from "~/engine/live-match";
import { SEASON_START_POSITION } from "~/engine/world-calendar";
import {
	appTRPCError,
	createTRPCRouter,
	publicProcedure,
} from "~/server/api/trpc";
import {
	AppError,
	type AppErrorData,
	appError,
	isAppError,
} from "~/server/app-error";
import { previewCoachPoints } from "~/server/game/coach-ranking";
import { FORMATION_IDS, STYLE_IDS } from "~/server/game/lineup";
import {
	loadLiveRow,
	loadViewContext,
	lockLiveRow,
	lockLiveRowAged,
	updateLiveProgress,
} from "~/server/game/load-match";
import {
	advanceMatch,
	applyChange,
	isAbandoned,
	type LiveRowLite,
	matchView,
} from "~/server/game/match-flow";
import { loadNationalities } from "~/server/game/nationalities";
import {
	dropStaleRowOnRoundMoved,
	exitInTx,
	finishInTx,
	idleStepInDb,
	playOthersInDb,
	playStageInDb,
	skipToWindowInDb,
	startInDb,
} from "~/server/game/round-tx";

const MAX_INT = 2147483647;
const id = z.number().int().positive().max(MAX_INT);
const gameId = id;
/** A position of the season (CALENDAR), from SEASON_START_POSITION on. */
const position = z.number().int().min(SEASON_START_POSITION).max(MAX_INT);

const changeInput = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("sub"), out: id, in: id }),
	z.object({
		kind: z.literal("tactic"),
		formation: z.enum(FORMATION_IDS),
		style: z.enum(STYLE_IDS),
	}),
]);

const bad = (error: AppErrorData) => appTRPCError("BAD_REQUEST", error);
const gameNotFound = () => appTRPCError("NOT_FOUND", appError("gameNotFound"));
const noLiveMatch = () => bad(appError("matchNotLive"));
const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

type Ctx = { db: Parameters<typeof loadViewContext>[0] };

async function viewOf(ctx: Ctx, row: LiveRowLite) {
	const playerIds = [row.setup.home, row.setup.away].flatMap((team) =>
		[...team.eleven, ...team.bench].flatMap((p) => (p ? [p.playerId] : [])),
	);
	const [context, nationalities] = await Promise.all([
		loadViewContext(ctx.db, row.gameId),
		loadNationalities(ctx.db, playerIds),
	]);
	if (!context) {
		throw gameNotFound();
	}
	const view = matchView(
		row,
		context.clubs,
		context.results,
		context.leagueApiId,
		context.competitionSeasonId,
		context.leagueOfClub,
		context.playout,
		nationalities,
	);
	return {
		...view,
		/** The user's coach points for this result; only at the end of the match, else null. */
		pointsPreview: await previewOrNull(ctx, row, view.score),
	};
}

/** The points preview is extra: a failure must not hide the end of the match. */
async function previewOrNull(
	ctx: Ctx,
	row: LiveRowLite,
	score: { home: number; away: number },
): Promise<number | null> {
	try {
		return await previewCoachPoints(ctx.db, row, score);
	} catch (e) {
		console.error("match.view: points preview failed", row.gameId, e);
		return null;
	}
}

/** Runs `f`, mapping an AppError to BAD_REQUEST (gameNotFound to NOT_FOUND). */
async function mapped<T>(f: () => Promise<T>): Promise<T> {
	try {
		return await f();
	} catch (e) {
		if (e instanceof AppError) {
			throw e.code === "gameNotFound" ? gameNotFound() : bad(e.toData());
		}
		throw e;
	}
}

/**
 * Plays the other countries of the started match without holding the answer. A failure costs
 * nothing but time: the end of the match plays what is missing.
 */
function playOthersInBackground(ctx: Ctx, gameId: number): void {
	playOthersInDb(ctx.db, gameId).catch((e: unknown) => {
		console.error("match.start: other countries failed", gameId, e);
	});
}

export const matchRouter = createTRPCRouter({
	/**
	 * Starts the round (the background matches of the user's country are played now, those of other
	 * countries after the answer is built); the live match begins at minute 0.
	 */
	start: publicProcedure
		.input(z.object({ gameId }))
		.mutation(async ({ ctx, input }) => {
			const row = await mapped(() =>
				startInDb(ctx.db, input.gameId, randomSeed()),
			);
			// The view first: the simulation is synchronous and would hold it back.
			const view = await viewOf(ctx, row);
			playOthersInBackground(ctx, input.gameId);
			return view;
		}),

	/**
	 * Plays the play-off or League Cup stage `seasonNo`/`step` without a match of the user
	 * (CALENDAR.PLAYOFF_POSITIONS, CALENDAR.cupAt) and writes it in one transaction.
	 * BAD_REQUEST outside those positions (`notStagePosition`), when the user plays in the stage, or
	 * `roundMoved` when the game is no longer at that position (another tab).
	 */
	playStage: publicProcedure
		.input(z.object({ gameId, seasonNo: id, step: position }))
		.mutation(async ({ ctx, input }) => {
			return mapped(() =>
				playStageInDb(ctx.db, input.gameId, randomSeed(), {
					seasonNo: input.seasonNo,
					round: input.step,
				}),
			);
		}),

	/**
	 * Plays position `seasonNo`/`step` fully in the background while the user has no club (league,
	 * cup or play-off position) and writes it in one transaction. BAD_REQUEST `employed` when he has
	 * a club, `offersPending` while his offers wait, `seasonOver` at the season end, `roundMoved`
	 * when the game is no longer at that position (another tab).
	 */
	idleStep: publicProcedure
		.input(z.object({ gameId, seasonNo: id, step: position }))
		.mutation(async ({ ctx, input }) => {
			return mapped(() =>
				idleStepInDb(ctx.db, input.gameId, randomSeed(), {
					seasonNo: input.seasonNo,
					round: input.step,
				}),
			);
		}),

	/**
	 * Plays idle positions (each in its own transaction) until the user has offers waiting or the
	 * season ends; `steps` = positions played (0 at the season end). BAD_REQUEST `employed` when he
	 * has a club, `offersPending` while offers already wait.
	 */
	skipToWindow: publicProcedure
		.input(z.object({ gameId }))
		.mutation(async ({ ctx, input }) => {
			const steps = await mapped(() =>
				skipToWindowInDb(ctx.db, input.gameId, randomSeed),
			);
			return { steps };
		}),

	/** The live match at the stored minute; null when no match is live. Pure read. */
	view: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			const row = await loadLiveRow(ctx.db, input.gameId);
			if (row?.status !== "live") return null;
			return viewOf(ctx, row);
		}),

	/**
	 * Moves the clock forward only (max the end of the match: 90, or 120 with extra time); adds AI
	 * subs for the user's unreplaced injured players.
	 */
	advance: publicProcedure
		.input(
			z.object({
				gameId,
				toMinute: z.number().int().min(0).max(EXTRA_TIME_END),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const row = await ctx.db.transaction(async (tx) => {
				const locked = await lockLiveRow(tx, input.gameId);
				if (!locked) throw noLiveMatch();
				const next = advanceMatch(locked, input.toMinute);
				if (!next.ok) throw bad(next.error);
				if (
					next.minute !== locked.minute ||
					next.changes.length !== locked.changes.length
				) {
					await updateLiveProgress(tx, input.gameId, {
						minute: next.minute,
						changes: next.changes,
					});
				}
				return { ...locked, minute: next.minute, changes: next.changes };
			});
			return viewOf(ctx, row);
		}),

	/** The user's substitution or tactic change at the current server minute. */
	change: publicProcedure
		.input(z.object({ gameId, change: changeInput }))
		.mutation(async ({ ctx, input }) => {
			const row = await ctx.db.transaction(async (tx) => {
				const locked = await lockLiveRow(tx, input.gameId);
				if (!locked) throw noLiveMatch();
				const next = applyChange(locked, input.change);
				if (!next.ok) throw bad(next.error);
				await updateLiveProgress(tx, input.gameId, { changes: next.changes });
				return { ...locked, changes: next.changes };
			});
			return viewOf(ctx, row);
		}),

	/**
	 * Ends the round in one transaction: conditional takeover of the live row at the end of the
	 * match, then results, player states and the next step. A second finish is BAD_REQUEST.
	 */
	finish: publicProcedure
		.input(z.object({ gameId }))
		.mutation(async ({ ctx, input }) => {
			return mapped(() =>
				dropStaleRowOnRoundMoved(ctx.db, input.gameId, () =>
					ctx.db.transaction((tx) => finishInTx(tx, input.gameId)),
				),
			);
		}),

	/**
	 * The user leaves the live match: the AI coaches the user's side from the current minute, the
	 * match is played to its end and the round is written, all in one transaction. Returns what finish
	 * returns; no live match is BAD_REQUEST.
	 */
	exit: publicProcedure
		.input(z.object({ gameId }))
		.mutation(async ({ ctx, input }) => {
			return mapped(() =>
				dropStaleRowOnRoundMoved(ctx.db, input.gameId, () =>
					ctx.db.transaction(async (tx) => {
						const locked = await lockLiveRow(tx, input.gameId);
						if (!locked) throw noLiveMatch();
						return exitInTx(tx, input.gameId, locked);
					}),
				),
			);
		}),

	/**
	 * Plays out an abandoned live match (no update for ABANDON_AFTER_MINUTES by the database
	 * clock) the same way as exit. Never throws for no row, a fresh match or a round that moved:
	 * it runs while game pages render.
	 */
	settle: publicProcedure
		.input(z.object({ gameId }))
		.mutation(async ({ ctx, input }) => {
			try {
				return await dropStaleRowOnRoundMoved(ctx.db, input.gameId, () =>
					ctx.db.transaction(async (tx) => {
						const aged = await lockLiveRowAged(tx, input.gameId);
						if (!aged || !isAbandoned(aged.updatedAt, aged.dbNow)) {
							return { settled: false };
						}
						await exitInTx(tx, input.gameId, aged.row);
						return { settled: true };
					}),
				);
			} catch (e) {
				// Called while rendering the game pages: never let a failed settle break them.
				if (isAppError(e, "roundMoved")) {
					console.warn("match.settle: round moved", input.gameId);
				} else {
					console.error("match.settle failed", input.gameId, e);
				}
				return { settled: false };
			}
		}),
});
