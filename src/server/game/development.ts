// Development of a career's world at the end of a season (S-07, FR-030/FR-039): with the write of
// step 49 -> 50 every player of the game gets developPlayer deltas (age, season ratings, his
// club's coach, the user's training focus for his club), stored in dugout_game_player_attributes,
// and the run is recorded in dugout_game_player_development. `developPlayers` and the row helpers
// are pure; developWorld is thin SQL around them.

import { sql } from "drizzle-orm";

import {
	ATTRIBUTE_IDS,
	type AttributeId,
	aggregateAttributes,
	type PlayerAttributes,
	type PlayerAttributeValues,
} from "~/engine/attributes";
import { deriveSeed } from "~/engine/live-match";
import {
	ageAt,
	DEVELOPING_ATTRIBUTES,
	developPlayer,
	STREAM_DEVELOPMENT,
	type TrainingFocus,
} from "~/engine/player-development";
import { createRng } from "~/engine/rng";
import { POOL_SEASON } from "~/import/world/england";
import {
	gamePlayerAttributes,
	gamePlayerDevelopment,
} from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { loadSeats } from "./coach-ranking";
import { loadGameSquads } from "./player-attributes";
import { coachOffsetsOf } from "./ranking";
import { focusShares, loadTrainingSteps } from "./training";

/** Calendar year of season `seasonNo` of a game (its start year, as load-transition's yearOf). */
export const seasonYearOf = (seasonNo: number) => POOL_SEASON + seasonNo - 1;

/** Deltas on the 0.1 grid as integer tenths (the stored form of the history). */
export function toTenths(
	deltas: Record<AttributeId, number>,
): Record<AttributeId, number> {
	return Object.fromEntries(
		ATTRIBUTE_IDS.map((id) => [id, Math.round((deltas[id] ?? 0) * 10)]),
	) as Record<AttributeId, number>;
}

/** Sum of the stored deltas (tenths) per attribute over several history rows. */
export function sumTenths(
	rows: Partial<Record<AttributeId, number>>[],
): Record<AttributeId, number> {
	const sum = Object.fromEntries(ATTRIBUTE_IDS.map((id) => [id, 0])) as Record<
		AttributeId,
		number
	>;
	for (const r of rows) {
		for (const id of ATTRIBUTE_IDS) sum[id] += Number(r[id] ?? 0);
	}
	return sum;
}

export type SeasonRating = { apps: number; avgTenths: number | null };

export type DevelopWorldInput = {
	gameId: number;
	seasonNo: number;
	players: PlayerAttributes[];
	/** Birth date per player id; missing or null = unknown. */
	birthDates: Map<number, string | null>;
	/** Rated appearances and average rating (tenths) of the season per player id; missing = none. */
	ratings: Map<number, SeasonRating>;
	/** coachRatingOffset per club id; missing = 0. */
	coachOffsets: Map<number, number> | undefined;
	/** The user's club (gets `humanShares`), null when the game has no human seat. */
	humanClubId: number | null;
	humanShares: Partial<Record<TrainingFocus, number>>;
};

export type DevelopedPlayer = {
	playerId: number;
	values: PlayerAttributeValues;
	history: typeof gamePlayerDevelopment.$inferInsert;
};

/** developPlayer for every player of the world, each with his own rng stream. */
export function developPlayers(input: DevelopWorldInput): DevelopedPlayer[] {
	const year = seasonYearOf(input.seasonNo);
	return input.players.map((p) => {
		const age = ageAt(input.birthDates.get(p.playerId) ?? null, year);
		const rating = input.ratings.get(p.playerId);
		const ratedApps = rating?.apps ?? 0;
		const avgTenths = rating?.avgTenths ?? null;
		const coachOffset = input.coachOffsets?.get(p.clubId) ?? 0;
		const rng = createRng(
			deriveSeed(input.gameId, STREAM_DEVELOPMENT, input.seasonNo, p.playerId),
		);
		const result = developPlayer(
			{
				values: p.values,
				position: p.position,
				age,
				ratedApps,
				avgRating: avgTenths === null ? null : avgTenths / 10,
				coachOffset,
				focusShares:
					p.clubId === input.humanClubId ? input.humanShares : { balanced: 1 },
			},
			rng,
		);
		return {
			playerId: p.playerId,
			values: result.values,
			history: {
				gameId: input.gameId,
				seasonNo: input.seasonNo,
				playerId: p.playerId,
				clubId: p.clubId,
				age,
				ratedApps,
				avgRating: avgTenths === null ? null : Math.round(avgTenths),
				coachOffset,
				overallBefore: p.overall,
				overallAfter: aggregateAttributes(result.values, p.position).overall,
				deltas: toTenths(result.deltas),
			},
		};
	});
}

/** Postgres array literal of numbers (ids or values on the 0.1 grid). */
const pgArray = (xs: number[]) => `{${xs.join(",")}}`;

/** Rows per statement of the update and the history insert. */
const WRITE_CHUNK = 1000;

/**
 * Develops every player of the game at the end of `seasonNo` and records it; returns the number of
 * players. Run once, in the transaction of the write that moves the game to SEASON_END_STEP, after
 * the coach points (the position guard of writeRoundFinish makes a repeat roll back; the history's
 * primary key rejects a second run of the same season).
 */
export async function developWorld(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<number> {
	const squads = await loadGameSquads(tx, gameId);
	const players = [...squads.values()].flat();
	if (players.length === 0) return 0;

	const births = await tx.execute<{ id: number; birth_date: string | null }>(
		sql`select p.id, p.birth_date::text as birth_date
			from dugout_game_player_attributes a
			join dugout_player p on p.id = a.player_id
			where a.game_id = ${gameId}`,
	);
	const ratings = await tx.execute<{
		player_id: number;
		apps: number;
		avg: number | null;
	}>(
		sql`select player_id, count(*)::int as apps, avg(rating)::float8 as avg
			from dugout_game_player_match
			where game_id = ${gameId} and season_no = ${seasonNo} and rating is not null
			group by player_id`,
	);
	const seats = await loadSeats(tx, gameId, seasonNo);
	const [human] = await tx.execute<{ club_id: number }>(
		sql`select club_id from dugout_game_coach where game_id = ${gameId} and is_human`,
	);
	const steps = await loadTrainingSteps(tx, gameId, seasonNo);

	const developed = developPlayers({
		gameId,
		seasonNo,
		players,
		birthDates: new Map(births.map((b) => [Number(b.id), b.birth_date])),
		ratings: new Map(
			ratings.map((r) => [
				Number(r.player_id),
				{
					apps: Number(r.apps),
					avgTenths: r.avg === null ? null : Number(r.avg),
				},
			]),
		),
		coachOffsets: coachOffsetsOf([...seats]),
		humanClubId: human ? Number(human.club_id) : null,
		humanShares: focusShares(steps),
	});

	const t = gamePlayerAttributes;
	for (let i = 0; i < developed.length; i += WRITE_CHUNK) {
		const chunk = developed.slice(i, i + WRITE_CHUNK);
		const sets = sql.join(
			DEVELOPING_ATTRIBUTES.map(
				(id) => sql`${sql.identifier(t[id].name)} = v.${sql.identifier(id)}`,
			),
			sql`, `,
		);
		const arrays = sql.join(
			[
				sql`${pgArray(chunk.map((d) => d.playerId))}::int[]`,
				...DEVELOPING_ATTRIBUTES.map(
					(id) =>
						sql`${pgArray(chunk.map((d) => Math.round(d.values[id] * 10) / 10))}::real[]`,
				),
			],
			sql`, `,
		);
		const names = sql.join(
			[
				sql`player_id`,
				...DEVELOPING_ATTRIBUTES.map((id) => sql.identifier(id)),
			],
			sql`, `,
		);
		await tx.execute(
			sql`update dugout_game_player_attributes a set ${sets}
				from unnest(${arrays}) as v(${names})
				where a.game_id = ${gameId} and a.player_id = v.player_id`,
		);
		await tx.insert(gamePlayerDevelopment).values(chunk.map((d) => d.history));
	}
	return developed.length;
}
