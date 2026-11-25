// DB layer of the coach points: the start points of a career and, in the transaction of a step
// write, the ledger (game_coach_match), the points and the ranking of the seats. Thin SQL; the
// formula is in ~/engine/coach-points.ts, the start ranking in world.ts.

import { type SQL, sql } from "drizzle-orm";

import {
	type PointsMatch,
	pointsOfWrite,
	rankCoaches,
} from "~/engine/coach-points";
import type { MatchModel } from "~/engine/match";
import { gameCoachMatch } from "~/server/db/schema";
import { loadSeasonMatchModel } from "~/server/engine-input/competition-season";
import type { DbOrTx } from "./load-career";
import type { RoundFinish } from "./match-flow";
import { POOL_TIER, startRanking } from "./world";

type RankedSeat = { coachId: number; points: number; rank: number };

/** `(id, points, rank)` rows for `update ... from (values ...)`. */
const seatValues = (rows: RankedSeat[]): SQL =>
	sql.join(
		rows.map(
			(r) => sql`(${r.coachId}::int, ${r.points}::float8, ${r.rank}::int)`,
		),
		sql`, `,
	);

/**
 * Start points of every seat of a game (startRanking over the competitions of season 1): sets
 * seed_points, points, rank and prev_rank and stamps game.ranking_seeded_at. Called by
 * createCareer, and at the first step write of a career created before the coach points.
 */
export async function seedCoachPoints(
	tx: DbOrTx,
	gameId: number,
): Promise<void> {
	const seats = await tx.execute<{
		coach_id: number;
		club_id: number;
		is_human: boolean;
		club_name: string;
		source_key: string | null;
	}>(
		sql`select h.id as coach_id, h.club_id, h.is_human, c.name as club_name, c.source_key
			from dugout_game_coach h
			join dugout_club c on c.id = h.club_id
			where h.game_id = ${gameId}`,
	);
	const fixtures = await tx.execute<{
		competition_season_id: number;
		tier: number;
		home_club_id: number;
		away_club_id: number;
		home_goals: number | null;
		away_goals: number | null;
	}>(
		sql`select gc.competition_season_id, gc.tier, f.home_club_id, f.away_club_id,
				f.home_goals, f.away_goals
			from dugout_game_competition gc
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = 1`,
	);
	const ranked = startRanking(
		seats.map((s) => ({
			coachId: s.coach_id,
			clubId: s.club_id,
			isHuman: s.is_human,
			clubName: s.club_name,
			sourceKey: s.source_key,
		})),
		fixtures.map((f) => ({
			competitionSeasonId: f.competition_season_id,
			tier: f.tier,
			homeClubId: f.home_club_id,
			awayClubId: f.away_club_id,
			homeGoals: f.home_goals,
			awayGoals: f.away_goals,
		})),
	);
	if (ranked.length > 0) {
		await tx.execute(
			sql`update dugout_game_coach h
				set points = v.points, seed_points = v.points, rank = v.rank, prev_rank = v.rank
				from (values ${seatValues(ranked)}) as v(id, points, rank)
				where h.game_id = ${gameId} and h.id = v.id`,
		);
	}
	await tx.execute(
		sql`update dugout_game set ranking_seeded_at = now() where id = ${gameId}`,
	);
}

/**
 * Every seat of a game with its points, its club's competition and tier in `seasonNo`, and whether
 * the game has its start points.
 */
async function loadSeats(tx: DbOrTx, gameId: number, seasonNo: number) {
	return tx.execute<{
		coach_id: number;
		club_id: number;
		points: number;
		club_name: string;
		competition_season_id: number | null;
		tier: number | null;
		seeded: boolean;
	}>(
		sql`select h.id as coach_id, h.club_id, h.points, c.name as club_name,
				w.competition_season_id, w.tier, g.ranking_seeded_at is not null as seeded
			from dugout_game g
			join dugout_game_coach h on h.game_id = g.id
			join dugout_club c on c.id = h.club_id
			left join (
				select distinct f.home_club_id as club_id, gc.competition_season_id, gc.tier
				from dugout_game_competition gc
				join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				where gc.game_id = ${gameId} and gc.season_no = ${seasonNo}
			) w on w.club_id = h.club_id
			where g.id = ${gameId}`,
	);
}

/**
 * The coach points of a step write, inside its transaction (after writeRoundFinish): start points
 * when the game has none, the deltas of every match of the write (pointsOfWrite) appended to the
 * ledger (on conflict do nothing), then prev_rank = rank, points = seed_points + the ledger's sum
 * and the new rank of every seat. Models come from the row; a competition without one (older rows)
 * is read from its version. Any error rolls the whole step write back.
 */
export async function applyCoachPoints(
	tx: DbOrTx,
	gameId: number,
	finish: RoundFinish,
): Promise<void> {
	const { seasonNo } = finish.from;
	let seats = await loadSeats(tx, gameId, seasonNo);
	if (seats[0] && !seats[0].seeded) {
		await seedCoachPoints(tx, gameId);
		seats = await loadSeats(tx, gameId, seasonNo);
	}
	const competitionOf = new Map<number, number>();
	const tiers = new Map<number, number>();
	for (const s of seats) {
		if (s.competition_season_id === null || s.tier === null) continue;
		competitionOf.set(s.club_id, s.competition_season_id);
		tiers.set(s.competition_season_id, s.tier);
	}

	const models = new Map<number, MatchModel>(
		Object.entries(finish.models ?? {}).map(([id, m]) => [Number(id), m]),
	);
	const matches: PointsMatch[] = [];
	for (const m of finish.matches) {
		const competitionSeasonId =
			m.competitionSeasonId ?? competitionOf.get(m.homeClubId);
		if (competitionSeasonId === undefined) {
			throw new Error(
				`coach-ranking: no competition for fixture ${m.fixtureId} of game ${gameId}`,
			);
		}
		// The user's match: its league plays the model the match was started with.
		if (m.competitionSeasonId === null && finish.ownModel) {
			models.set(competitionSeasonId, finish.ownModel);
		}
		matches.push({ ...m, competitionSeasonId });
	}
	for (const id of new Set(matches.map((m) => m.competitionSeasonId))) {
		if (!models.has(id)) models.set(id, await loadSeasonMatchModel(tx, id));
	}

	const { deltas } = pointsOfWrite({
		matches,
		seats: new Map(
			seats.map((s) => [
				s.club_id,
				{ coachId: s.coach_id, points: Number(s.points) },
			]),
		),
		models,
		tiers,
	});
	if (deltas.length > 0) {
		await tx
			.insert(gameCoachMatch)
			.values(deltas.map((d) => ({ gameId, seasonNo, ...d })))
			.onConflictDoNothing({
				target: [
					gameCoachMatch.gameId,
					gameCoachMatch.seasonNo,
					gameCoachMatch.fixtureId,
					gameCoachMatch.coachId,
				],
			});
	}

	// Summed from the ledger, not incremented: a repeated write cannot count a match twice.
	const sums = await tx.execute<{ coach_id: number; points: number }>(
		sql`select h.id as coach_id, h.seed_points + coalesce(m.delta, 0) as points
			from dugout_game_coach h
			left join (
				select coach_id, sum(delta) as delta from dugout_game_coach_match
				where game_id = ${gameId}
				group by coach_id
			) m on m.coach_id = h.id
			where h.game_id = ${gameId}`,
	);
	const pointsOf = new Map(sums.map((s) => [s.coach_id, Number(s.points)]));
	const rows = seats.map((s) => ({
		coachId: s.coach_id,
		points: pointsOf.get(s.coach_id) ?? 0,
		tier: s.tier ?? POOL_TIER,
		clubName: s.club_name,
	}));
	if (rows.length === 0) return;
	const ranks = rankCoaches(rows);
	const ranked = rows.map((r) => ({
		coachId: r.coachId,
		points: r.points,
		rank: ranks.get(r.coachId) ?? rows.length,
	}));
	await tx.execute(
		sql`update dugout_game_coach h
			set prev_rank = h.rank, points = v.points, rank = v.rank
			from (values ${seatValues(ranked)}) as v(id, points, rank)
			where h.game_id = ${gameId} and h.id = v.id`,
	);
}
