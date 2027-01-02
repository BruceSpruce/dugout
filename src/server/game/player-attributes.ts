// Attributes of a career's world (dugout_game_player_attributes): computed once when the career is
// created (snapshotWorldAttributes: squad sources of season 1, one club per player, each source at
// its tier) and read back by the game (loadGameSquads), the aggregates rebuilt by
// aggregateAttributes. `playerFromRow` / `attributeRow` / `withPotentials` are pure; the rest is
// thin SQL.

import { and, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";

import {
	ATTRIBUTE_IDS,
	type AttributeId,
	aggregateAttributes,
	type PlayerAttributes,
	type PlayerAttributeValues,
	type Position,
	round1,
} from "~/engine/attributes";
import {
	birthDateOrAssumed,
	drawPotential,
	STREAM_POTENTIAL,
} from "~/engine/generations";
import { deriveSeed } from "~/engine/live-match";
import { ageAt } from "~/engine/player-development";
import { createRng } from "~/engine/rng";
import { computeTierAttributes } from "~/engine/tier-strength";
import { seasonYearOf } from "~/import/world/england";
import { AppError } from "~/server/app-error";
import { gamePlayerAttributes, player } from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { loadAttributesInput } from "~/server/engine-input/attributes-input";
import {
	POOL_TIER,
	type SquadSourceCompetition,
	squadSourcesOf,
	worldSquads,
} from "./world";

/** The 18 attributes and class, in the order of the stored columns. */
export const STORED_VALUE_IDS = [...ATTRIBUTE_IDS, "class"] as const;

type StoredValueId = (typeof STORED_VALUE_IDS)[number];

/** Rows per insert statement (26 columns: ~13k parameters, far below the 65k limit). */
const INSERT_CHUNK = 500;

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
		squad_source: string;
	}>(
		sql`select gc.season_no, gc.stage, cs.game_id as owner_game_id, gc.competition_season_id,
				cs.league_api_id, cs.squad_source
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
			squadSource: r.squad_source,
		})),
	);
}

/**
 * One club per player of the career's world (worldSquads over every squad row of the squad source
 * competitions: minutes and minute-weighted rating of that competition season, its tier): the club
 * he starts the career at (start swaps and transfers move the stored rows later). Throws with the club's name when a world club keeps fewer than 11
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
	const pools = sources.filter((s) => s.pool);
	const poolIds =
		pools.length === 0
			? sql`null`
			: sql.join(
					pools.map((s) => sql`${s.competitionSeasonId}`),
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
				union
				-- The European pool has no fixtures.
				select club_id from dugout_squad_member where competition_season_id in (${poolIds})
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
 * Attributes of every player of the career's world, computed from the season stats: each squad
 * source competition at its tier and strength offset (computeTierAttributes), each player in his one club
 * (loadWorldClubOf, with its `worldSquadTooSmall`), once (the first source by tier keeps him).
 * What snapshotWorldAttributes stores and career:smoke recomputes.
 */
export async function computeWorldAttributes(
	db: DbOrTx,
	gameId: number,
): Promise<PlayerAttributes[]> {
	return computeSourceAttributes(db, await loadSquadSources(db, gameId));
}

/**
 * computeWorldAttributes of the squad sources `sources`; `wanted` leaves out the players of the other
 * competitions, whose clubs still decide who plays where.
 */
export async function computeSourceAttributes(
	db: DbOrTx,
	sources: SquadSourceCompetition[],
	wanted: (source: SquadSourceCompetition) => boolean = () => true,
): Promise<PlayerAttributes[]> {
	const clubOf = await loadWorldClubOf(db, sources);
	const seen = new Set<number>();
	const out: PlayerAttributes[] = [];
	for (const s of sources.filter(wanted)) {
		const attrs = await loadAttributesInput(db, s.competitionSeasonId);
		if (!attrs) {
			// game_competition references the row, so it cannot be missing.
			throw new Error(
				`player-attributes: no competition season ${s.competitionSeasonId}`,
			);
		}
		for (const p of computeTierAttributes(
			attrs.players,
			s.tier,
			s.strengthOffset,
		)) {
			if (clubOf.get(p.playerId) !== p.clubId || seen.has(p.playerId)) continue;
			seen.add(p.playerId);
			out.push(p);
		}
	}
	return out;
}

export type GamePlayerAttributesRow = typeof gamePlayerAttributes.$inferInsert;

/** The stored row of one player (aggregates and name are not stored: rebuilt on read). */
export function attributeRow(
	gameId: number,
	p: PlayerAttributes,
): GamePlayerAttributesRow {
	const row: GamePlayerAttributesRow = {
		gameId,
		playerId: p.playerId,
		clubId: p.clubId,
		position: p.position,
		minutes: p.minutes,
		potential: p.potential ?? null,
		...p.values,
	};
	return row;
}

/** A stored row as read back, joined with the player's name and height. */
export type StoredAttributesRow = {
	playerId: number;
	name: string;
	clubId: number;
	position: Position;
	minutes: number;
	heightCm: number | null;
	potential?: number | null;
} & Record<StoredValueId, number>;

/**
 * PlayerAttributes of a stored row. The columns are float4: every value is rounded back to one
 * decimal, which gives exactly the double the engine computed (its values are round1 results), so
 * the aggregates equal the ones computeTierAttributes returned.
 */
export function playerFromRow(row: StoredAttributesRow): PlayerAttributes {
	const values = Object.fromEntries(
		STORED_VALUE_IDS.map((id) => [id, round1(Number(row[id]))]),
	) as PlayerAttributeValues;
	return {
		playerId: row.playerId,
		name: row.name,
		clubId: row.clubId,
		position: row.position,
		minutes: row.minutes,
		...aggregateAttributes(values, row.position),
		values,
		heightCm: row.heightCm,
		potential:
			row.potential == null ? row.potential : round1(Number(row.potential)),
	};
}

/**
 * The players with a potential for each who has none yet (drawPotential at his age in `seasonNo`),
 * each from his own stream, so the draw does not depend on the order.
 */
export function withPotentials(input: {
	gameId: number;
	seasonNo: number;
	players: readonly PlayerAttributes[];
	/** Birth date per player id; missing or null = unknown (birthDateOrAssumed). */
	birthDates: ReadonlyMap<number, string | null>;
}): (PlayerAttributes & { potential: number })[] {
	const { gameId, seasonNo, birthDates } = input;
	const year = seasonYearOf(seasonNo);
	return input.players.map((p) => {
		if (p.potential != null) return { ...p, potential: p.potential };
		const born = birthDateOrAssumed(birthDates.get(p.playerId) ?? null);
		const potential = drawPotential(
			{ overall: p.overall, age: ageAt(born, year), position: p.position },
			createRng(deriveSeed(gameId, STREAM_POTENTIAL, seasonNo, p.playerId)),
		);
		return { ...p, potential };
	});
}

/** Squad order: overall descending, then player id. */
export const bySquadOrder = (a: PlayerAttributes, b: PlayerAttributes) =>
	b.overall - a.overall || a.playerId - b.playerId;

/**
 * Computes the world's attributes (computeWorldAttributes) with the players' potentials
 * (withPotentials of season 1) and stores them for the game, in chunks; returns the number of rows
 * written. Run once, in the career's creating transaction.
 */
export async function snapshotWorldAttributes(
	tx: DbOrTx,
	gameId: number,
): Promise<number> {
	const world = await computeWorldAttributes(tx, gameId);
	const births = await tx.execute<{ id: number; birth_date: string | null }>(
		sql`select id, birth_date::text as birth_date from dugout_player
			where id = any(${`{${world.map((p) => p.playerId).join(",")}}`}::int[])`,
	);
	const players = withPotentials({
		gameId,
		seasonNo: 1,
		players: world,
		birthDates: new Map(births.map((b) => [Number(b.id), b.birth_date])),
	});
	const rows = players.map((p) => attributeRow(gameId, p));
	for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
		await tx
			.insert(gamePlayerAttributes)
			.values(rows.slice(i, i + INSERT_CHUNK));
	}
	return rows.length;
}

/** Stored players of a game matching `where` (drizzle condition on gamePlayerAttributes). */
async function selectStored(
	db: DbOrTx,
	where: SQL | undefined,
): Promise<PlayerAttributes[]> {
	const t = gamePlayerAttributes;
	const valueColumns = Object.fromEntries(
		STORED_VALUE_IDS.map((id) => [id, t[id]]),
	) as { [K in StoredValueId]: (typeof t)[K] };
	const rows: StoredAttributesRow[] = await db
		.select({
			playerId: t.playerId,
			name: player.name,
			clubId: t.clubId,
			position: t.position,
			minutes: t.minutes,
			heightCm: player.heightCm,
			potential: t.potential,
			...valueColumns,
		})
		.from(t)
		.innerJoin(player, eq(player.id, t.playerId))
		.where(where);
	return rows.map(playerFromRow);
}

/** Every stored player of a game, the retired included (career:smoke). */
export const loadStoredPlayers = (
	db: DbOrTx,
	gameId: number,
): Promise<PlayerAttributes[]> =>
	selectStored(db, eq(gamePlayerAttributes.gameId, gameId));

/**
 * Squads of a game from its stored attributes, by club (of one club with `clubId`, of the listed
 * clubs with a `clubId` list), each in bySquadOrder, without the retired players. AppError `careerAttributesMissing` when the game has no stored attributes (a
 * career created before they were stored); an unknown club just has no squad.
 */
export async function loadGameSquads(
	db: DbOrTx,
	gameId: number,
	clubId?: number | number[],
): Promise<Map<number, PlayerAttributes[]>> {
	if (Array.isArray(clubId) && clubId.length === 0) return new Map();
	const t = gamePlayerAttributes;
	const players = await selectStored(
		db,
		and(
			eq(t.gameId, gameId),
			isNull(t.retiredSeason),
			clubId === undefined
				? undefined
				: Array.isArray(clubId)
					? inArray(t.clubId, clubId)
					: eq(t.clubId, clubId),
		),
	);
	if (players.length === 0) {
		const any =
			clubId === undefined
				? []
				: await db
						.select({ playerId: t.playerId })
						.from(t)
						.where(eq(t.gameId, gameId))
						.limit(1);
		if (any.length === 0) {
			throw new AppError("careerAttributesMissing", { gameId });
		}
	}
	const squads = new Map<number, PlayerAttributes[]>();
	for (const p of players) {
		const list = squads.get(p.clubId);
		if (list) list.push(p);
		else squads.set(p.clubId, [p]);
	}
	for (const list of squads.values()) list.sort(bySquadOrder);
	return squads;
}

/** Fields of a player compared exactly between stored and recomputed attributes. */
const COMPARED_FIELDS = ["clubId", "position", "minutes"] as const;

/** Aggregates compared against aggregateAttributes of the expected values. */
const COMPARED_AGGREGATES = [
	"attack",
	"creativity",
	"defense",
	"goalkeeping",
	"discipline",
	"overall",
] as const;

/** Value of one stored value in tenths (every value is on the 0.1 grid). */
const tenths = (x: number) => Math.round(x * 10);

/**
 * Stored against recomputed attributes of a world: players only stored / only recomputed, and
 * players with a field that differs, with the first difference as an example. Club, position and
 * minutes must be equal; each of the 19 values must equal, in tenths, the recomputed value plus the
 * sum of the player's development deltas (`deltas`: integer tenths per attribute, missing = none;
 * the class never develops); the aggregates (the discipline aggregate is the discipline value) must
 * equal aggregateAttributes of those expected values.
 */
export function compareWorldAttributes(
	stored: PlayerAttributes[],
	computed: PlayerAttributes[],
	deltas: Map<number, Partial<Record<AttributeId, number>>> = new Map(),
): {
	onlyStored: number;
	onlyComputed: number;
	differing: number;
	example: string | null;
} {
	const byId = new Map(computed.map((p) => [p.playerId, p]));
	let onlyStored = 0;
	let differing = 0;
	let example: string | null = null;
	const differ = (playerId: number, f: string, s: unknown, c: unknown) => {
		differing++;
		example ??= `player ${playerId} ${f}: stored ${String(s)}, computed ${String(c)}`;
	};
	for (const s of stored) {
		const c = byId.get(s.playerId);
		if (!c) {
			onlyStored++;
			continue;
		}
		byId.delete(s.playerId);
		const field = COMPARED_FIELDS.find((f) => s[f] !== c[f]);
		if (field !== undefined) {
			differ(s.playerId, field, s[field], c[field]);
			continue;
		}
		const d = deltas.get(s.playerId);
		const expected = {} as PlayerAttributeValues;
		for (const id of STORED_VALUE_IDS) {
			const delta = id === "class" ? 0 : (d?.[id] ?? 0);
			expected[id] = (tenths(c.values[id]) + delta) / 10;
		}
		const value = STORED_VALUE_IDS.find(
			(id) => tenths(s.values[id]) !== tenths(expected[id]),
		);
		if (value !== undefined) {
			const shown = d ? `${expected[value]} (with deltas)` : c.values[value];
			differ(s.playerId, value, s.values[value], shown);
			continue;
		}
		const agg = aggregateAttributes(expected, c.position);
		const aggregate = COMPARED_AGGREGATES.find((f) => s[f] !== agg[f]);
		if (aggregate !== undefined) {
			differ(s.playerId, aggregate, s[aggregate], agg[aggregate]);
		}
	}
	return { onlyStored, onlyComputed: byId.size, differing, example };
}
