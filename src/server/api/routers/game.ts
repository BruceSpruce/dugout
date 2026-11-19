import { desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { bestElevenFor, teamRatings } from "~/engine/tactics";
import {
	appTRPCError,
	createTRPCRouter,
	publicProcedure,
} from "~/server/api/trpc";
import { appError } from "~/server/app-error";
import {
	club,
	coach,
	competitionSeason,
	game,
	gameLineup,
} from "~/server/db/schema";
import { zonesFor } from "~/server/game/league-zones";
import { loadLeagues } from "~/server/game/leagues";
import {
	aiProposal,
	FORMATION_IDS,
	loadClubSquad,
	STYLE_IDS,
	sortSquad,
	squadForRound,
	validateAvailability,
	validateLineup,
} from "~/server/game/lineup";
import {
	loadRoundScreenInput,
	loadSeasonClubs,
} from "~/server/game/load-round-screen";
import {
	loadCompletedResults,
	loadSeasonGame,
	loadSeasonGoals,
	loadSeasonResults,
} from "~/server/game/load-season";
import { buildRoundScreen } from "~/server/game/round-screen";
import {
	completedSeasons,
	gameHistory,
	seasonSummary,
} from "~/server/game/season-summary";
import { buildStandings } from "~/server/game/standings";

const gameNotFound = () => appTRPCError("NOT_FOUND", appError("gameNotFound"));
const MAX_INT = 2147483647;
const id = z.number().int().positive().max(MAX_INT);
const gameId = id;
const formationInput = z.enum(FORMATION_IDS);
const styleInput = z.enum(STYLE_IDS);
const bench = z.array(id).max(9);

const seasonNotLoaded = () =>
	appTRPCError("NOT_FOUND", appError("seasonNotLoaded"));

export const gameRouter = createTRPCRouter({
	leagues: publicProcedure.query(({ ctx }) => loadLeagues(ctx.db)),

	clubs: publicProcedure
		.input(z.object({ competitionSeasonId: id }))
		.query(async ({ ctx, input }) => {
			const [season] = await ctx.db
				.select({ id: competitionSeason.id })
				.from(competitionSeason)
				.where(eq(competitionSeason.id, input.competitionSeasonId));
			if (!season) {
				throw seasonNotLoaded();
			}
			const clubs = await loadSeasonClubs(ctx.db, season.id);
			const coaches =
				clubs.length > 0
					? await ctx.db
							.select({
								clubId: coach.clubId,
								name: coach.name,
								formation: coach.formation,
							})
							.from(coach)
							.where(
								inArray(
									coach.clubId,
									clubs.map((c) => c.clubId),
								),
							)
					: [];
			const coachOf = new Map(coaches.map((c) => [c.clubId, c]));
			return clubs.map((c) => {
				const k = coachOf.get(c.clubId);
				return {
					...c,
					coach: k ? { name: k.name, formation: k.formation } : null,
				};
			});
		}),

	create: publicProcedure
		.input(z.object({ competitionSeasonId: id, clubId: id }))
		.mutation(async ({ ctx, input }) => {
			const leagues = await loadLeagues(ctx.db);
			const league = leagues.find(
				(l) => l.competitionSeasonId === input.competitionSeasonId,
			);
			if (!league) {
				throw seasonNotLoaded();
			}
			if (!league.playable) {
				throw appTRPCError("BAD_REQUEST", appError("leagueNoSquads"));
			}
			const clubs = await loadSeasonClubs(ctx.db, league.competitionSeasonId);
			if (!clubs.some((c) => c.clubId === input.clubId)) {
				throw appTRPCError("BAD_REQUEST", appError("clubNotInSeason"));
			}
			const [created] = await ctx.db
				.insert(game)
				.values({
					competitionSeasonId: league.competitionSeasonId,
					clubId: input.clubId,
				})
				.returning({ id: game.id });
			if (!created) {
				throw appTRPCError(
					"INTERNAL_SERVER_ERROR",
					appError("gameCreateFailed"),
				);
			}
			return { gameId: created.id };
		}),

	list: publicProcedure.query(async ({ ctx }) => {
		const rows = await ctx.db
			.select({
				gameId: game.id,
				clubName: club.name,
				leagueName: competitionSeason.name,
				seasonNo: game.seasonNo,
				currentRound: game.currentRound,
				createdAt: game.createdAt,
			})
			.from(game)
			.innerJoin(club, eq(club.id, game.clubId))
			.innerJoin(
				competitionSeason,
				eq(competitionSeason.id, game.competitionSeasonId),
			)
			.orderBy(desc(game.createdAt), desc(game.id));
		return rows;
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

	roundScreen: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			const data = await loadRoundScreenInput(ctx.db, input.gameId);
			if (!data) {
				throw gameNotFound();
			}
			return buildRoundScreen(data);
		}),

	season: publicProcedure
		.input(z.object({ gameId, seasonNo: id }))
		.query(async ({ ctx, input }) => {
			const g = await loadSeasonGame(ctx.db, input.gameId);
			if (!g) {
				throw gameNotFound();
			}
			// Only completed seasons: the current one is still running, later ones do not exist.
			if (input.seasonNo >= g.seasonNo) {
				throw appTRPCError("NOT_FOUND", appError("seasonNotCompleted"));
			}
			const results = await loadSeasonResults(
				ctx.db,
				input.gameId,
				input.seasonNo,
			);
			const goals = await loadSeasonGoals(ctx.db, input.gameId, input.seasonNo);
			const summary = seasonSummary({
				seasonNo: input.seasonNo,
				clubs: g.clubs,
				results,
				userClubId: g.clubId,
			});
			// Finished season: no nextFixtures, so no "?" in the form.
			const standings = buildStandings({
				clubs: g.clubs,
				fixtures: results,
				results,
				goals,
			});
			return {
				...summary,
				standings,
				zones: zonesFor(g.leagueApiId, g.clubs.length),
				userClubId: g.clubId,
			};
		}),

	history: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			const g = await loadSeasonGame(ctx.db, input.gameId);
			if (!g) {
				throw gameNotFound();
			}
			const rows = await loadCompletedResults(ctx.db, input.gameId, g.seasonNo);
			const history = gameHistory({
				clubs: g.clubs,
				seasons: completedSeasons(rows, g.seasonNo),
				userClubId: g.clubId,
			});
			return { ...history, userClubId: g.clubId };
		}),

	lineup: publicProcedure
		.input(z.object({ gameId }))
		.query(async ({ ctx, input }) => {
			const data = await loadClubSquad(ctx.db, input.gameId);
			if (!data) {
				throw gameNotFound();
			}
			const [saved] = await ctx.db
				.select({
					formation: gameLineup.formation,
					style: gameLineup.style,
					starters: gameLineup.starters,
					bench: gameLineup.bench,
				})
				.from(gameLineup)
				.where(eq(gameLineup.gameId, input.gameId));
			const round = squadForRound(data.squad, data.states);
			const order = new Map(
				sortSquad(data.squad).map((p, i) => [p.playerId, i]),
			);
			return {
				// Base attributes plus `status` (kickoff fitness, injury / ban matches, availability).
				squad: [...round.withStatus].sort(
					(a, b) => (order.get(a.playerId) ?? 0) - (order.get(b.playerId) ?? 0),
				),
				saved: saved ?? null,
				proposal: aiProposal(round.available, "4-4-2"),
			};
		}),

	aiLineup: publicProcedure
		.input(z.object({ gameId, formation: formationInput }))
		.query(async ({ ctx, input }) => {
			const data = await loadClubSquad(ctx.db, input.gameId);
			if (!data) {
				throw gameNotFound();
			}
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
			const data = await loadClubSquad(ctx.db, input.gameId);
			if (!data) {
				throw gameNotFound();
			}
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
			const data = await loadClubSquad(ctx.db, input.gameId);
			if (!data) {
				throw gameNotFound();
			}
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
			await ctx.db
				.insert(gameLineup)
				.values({ gameId: input.gameId, ...values })
				.onConflictDoUpdate({
					target: gameLineup.gameId,
					set: { ...values, updatedAt: sql`now()` },
				});
			return { ok: true as const };
		}),
});
