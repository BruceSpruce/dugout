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

export type DevelopmentRow = {
	playerId: number;
	name: string;
	position: string;
	age: number | null;
	/** Average rating of the season; null = no rated appearance. */
	avgRating: number | null;
	ratedApps: number;
	overallBefore: number;
	overallAfter: number;
	/** The three largest changes by absolute value (attribute and delta in attribute points). */
	topDeltas: { id: AttributeId; delta: number }[];
};

export type DevelopmentSourceRow = {
	playerId: number;
	name: string;
	position: string;
	age: number | null;
	/** Average rating in tenths. */
	avgRating: number | null;
	ratedApps: number;
	overallBefore: number;
	overallAfter: number;
	/** Stored deltas in integer tenths. */
	deltas: Partial<Record<AttributeId, number>>;
};

const TOP_DELTAS = 3;

/** Shapes history rows for the screen: top 3 deltas, tenths to numbers, sorted by overall change. */
export function shapeDevelopment(
	rows: DevelopmentSourceRow[],
): DevelopmentRow[] {
	const shaped = rows.map((r) => ({
		playerId: r.playerId,
		name: r.name,
		position: r.position,
		age: r.age,
		avgRating: r.avgRating === null ? null : r.avgRating / 10,
		ratedApps: r.ratedApps,
		overallBefore: r.overallBefore,
		overallAfter: r.overallAfter,
		topDeltas: ATTRIBUTE_IDS.map((id) => ({
			id,
			delta: Number(r.deltas[id] ?? 0) / 10,
		}))
			.filter((d) => d.delta !== 0)
			.sort(
				(a, b) =>
					Math.abs(b.delta) - Math.abs(a.delta) ||
					ATTRIBUTE_IDS.indexOf(a.id) - ATTRIBUTE_IDS.indexOf(b.id),
			)
			.slice(0, TOP_DELTAS),
	}));
	return shaped.sort(
		(a, b) =>
			b.overallAfter - b.overallBefore - (a.overallAfter - a.overallBefore) ||
			a.name.localeCompare(b.name),
	);
}

/** Development of the user's club in `seasonNo` from the history; empty when there are no rows. */
export async function loadDevelopment(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<DevelopmentRow[]> {
	const rows = await db.execute<{
		player_id: number;
		name: string;
		position: string;
		age: number | null;
		avg_rating: number | null;
		rated_apps: number;
		overall_before: number;
		overall_after: number;
		deltas: Partial<Record<AttributeId, number>>;
	}>(
		sql`select d.player_id, p.name, a.position, d.age, d.avg_rating, d.rated_apps,
				d.overall_before, d.overall_after, d.deltas
			from dugout_game_player_development d
			join dugout_game_coach c
				on c.game_id = d.game_id and c.is_human and c.club_id = d.club_id
			join dugout_player p on p.id = d.player_id
			join dugout_game_player_attributes a
				on a.game_id = d.game_id and a.player_id = d.player_id
			where d.game_id = ${gameId} and d.season_no = ${seasonNo}`,
	);
	return shapeDevelopment(
		rows.map((r) => ({
			playerId: Number(r.player_id),
			name: r.name,
			position: r.position,
			age: r.age === null ? null : Number(r.age),
			avgRating: r.avg_rating === null ? null : Number(r.avg_rating),
			ratedApps: Number(r.rated_apps),
			overallBefore: Number(r.overall_before),
			overallAfter: Number(r.overall_after),
			deltas: r.deltas,
		})),
	);
}
