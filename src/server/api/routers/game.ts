import { eq, sql } from "drizzle-orm";
import { z } from "zod";

import { bestElevenFor, teamRatings } from "~/engine/tactics";
import { LOCALE_COOKIE, resolveLocale } from "~/i18n/locale";
import {
	appTRPCError,
	createTRPCRouter,
	publicProcedure,
} from "~/server/api/trpc";
import { appError } from "~/server/app-error";
import { game, gameLineup } from "~/server/db/schema";
import { zonesFor } from "~/server/game/league-zones";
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
	createCareer,
	loadCareerList,
	loadWorldClubs,
} from "~/server/game/load-career";
import { loadRoundScreenInput } from "~/server/game/load-round-screen";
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
import { POOL_TIER } from "~/server/game/world";
import en from "../../../../messages/en.json";
import pl from "../../../../messages/pl.json";

const gameNotFound = () => appTRPCError("NOT_FOUND", appError("gameNotFound"));
const MAX_INT = 2147483647;
const id = z.number().int().positive().max(MAX_INT);
const gameId = id;
const formationInput = z.enum(FORMATION_IDS);
const styleInput = z.enum(STYLE_IDS);
const bench = z.array(id).max(9);

const MAX_COACH_NAME = 60;

/** The default coach name in the request's language (locale cookie, else Accept-Language). */
function defaultCoachName(headers: Headers): string {
	const cookie = headers
		.get("cookie")
		?.split(";")
		.map((c) => c.trim().split("="))
		.find(([k]) => k === LOCALE_COOKIE)?.[1];
	const locale = resolveLocale(cookie, headers.get("accept-language"));
	return (locale === "pl" ? pl : en).career.defaultCoachName;
}

export const gameRouter = createTRPCRouter({
	/** Clubs of tiers 1-4 of the career world (by tier) with their coach; worldNotLoaded otherwise. */
	worldClubs: publicProcedure.query(async ({ ctx }) => {
		const loaded = await loadWorldClubs(ctx.db);
		if (!loaded.ok) throw appTRPCError("NOT_FOUND", loaded.error);
		return loaded.world.filter((c) => c.tier < POOL_TIER);
	}),

	/**
	 * Creates a career: without `clubId` at a random League Two club; `coachName` empty = the
	 * translated default ("Ty" / "You") of the request's language.
	 */
	create: publicProcedure
		.input(
			z.object({
				clubId: id.optional(),
				coachName: z.string().trim().max(MAX_COACH_NAME).optional(),
			}),
		)
		.mutation(async ({ ctx, input }) => {
			const created = await createCareer(ctx.db, {
				clubId: input.clubId,
				coachName: input.coachName || defaultCoachName(ctx.headers),
				rng: Math.random,
			});
			if (!created.ok) {
				const status =
					created.error.code === "worldNotLoaded"
						? "NOT_FOUND"
						: created.error.code === "clubNotInWorld"
							? "BAD_REQUEST"
							: "INTERNAL_SERVER_ERROR";
				throw appTRPCError(status, created.error);
			}
			return { gameId: created.gameId };
		}),

	list: publicProcedure.query(({ ctx }) => loadCareerList(ctx.db)),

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
				g.competitionSeasonId,
			);
			const goals = await loadSeasonGoals(
				ctx.db,
				input.gameId,
				input.seasonNo,
				g.competitionSeasonId,
			);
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
			const rows = await loadCompletedResults(
				ctx.db,
				input.gameId,
				g.seasonNo,
				g.competitionSeasonId,
			);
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
