// The generations of a career (FR-042, rules in ~/engine/generations.ts): at the start of every
// season from the second on, before the windows, old players retire and every club gets its academy
// players. The academy players are dugout_player rows owned by the game (`game_id`), a retired player
// keeps his attributes row (`retired_season`); both are written in the ledger dugout_game_generation.
// The row helpers are pure, runGenerations is the DB layer.

import { sql } from "drizzle-orm";

import type {
	AttributeId,
	PlayerAttributes,
	PlayerAttributeValues,
} from "~/engine/attributes";
import { bestEleven } from "~/engine/club-strength";
import {
	GENERATIONS,
	type JoinedPlayer,
	planGenerations,
	potentialStars,
	type RetiredPlayer,
	STREAM_RETIREMENT,
} from "~/engine/generations";
import { deriveSeed } from "~/engine/live-match";
import { ageAt } from "~/engine/player-development";
import { generatePerson } from "~/import/synthetic/generate";
import { seasonYearOf } from "~/import/world/england";
import {
	gameGeneration,
	gameLineup,
	gamePlayerAttributes,
	player,
} from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { loadLeagueClubs } from "./coach-market";
import { loadBirthDates, loadSeedKeys } from "./development";
import { loadPoolClubs } from "./europe-pool";
import { insertMessage, loadHumanClubId } from "./inbox";
import type { InboxMessage } from "./inbox-model";
import { loadPlayerStates } from "./lineup";
import {
	attributeRow,
	loadGameSquads,
	STORED_VALUE_IDS,
} from "./player-attributes";

// --- pure parts -------------------------------------------------------------------------------

/** Unique key of an academy player: his career, first season, club and number in the intake. */
export const academySourceKey = (
	gameId: number,
	seasonNo: number,
	p: { clubId: number; no: number },
): string => `academy:${gameId}:${seasonNo}:${p.clubId}:${p.no}`;

/**
 * The dugout_player row of an academy player of a club in `country`; his name and nationality follow
 * from the source key and the country.
 */
export function academyPlayerRow(
	gameId: number,
	seasonNo: number,
	p: JoinedPlayer,
	country: string,
): typeof player.$inferInsert & { sourceKey: string } {
	const sourceKey = academySourceKey(gameId, seasonNo, p);
	return {
		gameId,
		sourceKey,
		...generatePerson(sourceKey, country),
		birthDate: p.birthDate,
		heightCm: p.heightCm,
	};
}

/** The 18 attributes and class in integer tenths (the stored form of the start values). */
export const startTenths = (values: PlayerAttributeValues) =>
	Object.fromEntries(
		STORED_VALUE_IDS.map((id) => [id, Math.round(values[id] * 10)]),
	) as Record<AttributeId | "class", number>;

/**
 * Rated appearances with those of the clubs that play no matches (the European pool): the best eleven
 * of each counts as its regular players, so that they retire like regulars of a league.
 */
export function withPoolRegulars(
	ratedApps: ReadonlyMap<number, number>,
	squads: ReadonlyMap<number, PlayerAttributes[]>,
	poolClubs: Iterable<number>,
): Map<number, number> {
	const out = new Map(ratedApps);
	for (const clubId of poolClubs) {
		for (const p of bestEleven(squads.get(clubId) ?? [])) {
			out.set(p.playerId, GENERATIONS.retirement.regularApps);
		}
	}
	return out;
}

/** The inbox message of a summer for the user of `clubId` (null = unemployed). */
export function generationsMessage(
	clubId: number | null,
	joined: readonly { playerId: number; clubId: number }[],
	retired: readonly { playerId: number; clubId: number }[],
): Extract<InboxMessage, { kind: "generations" }> {
	const own = (rows: readonly { playerId: number; clubId: number }[]) =>
		rows.flatMap((p) => (p.clubId === clubId ? [p.playerId] : []));
	return {
		kind: "generations",
		params: {
			clubId,
			joined: own(joined),
			retired: own(retired),
			worldJoined: joined.length,
			worldRetired: retired.length,
		},
	};
}

/** Stars of a prospect (1-5); null above GENERATIONS.prospectMaxAge or without a known potential. */
export function prospectStars(
	p: { potential?: number | null; overall: number },
	age: number | null,
): number | null {
	if (p.potential == null || age === null) return null;
	if (age > GENERATIONS.prospectMaxAge) return null;
	return potentialStars(p.potential, p.overall);
}

/** The players with their stars in place of the raw potential, which must not reach the client. */
export function withPotentialStars<
	T extends { playerId: number; overall: number; potential?: number | null },
>(
	players: readonly T[],
	birthDates: ReadonlyMap<number, string>,
	seasonNo: number,
): (Omit<T, "potential"> & { potentialStars: number | null })[] {
	const year = seasonYearOf(seasonNo);
	return players.map((p) => {
		const { potential: _raw, ...rest } = p;
		const age = ageAt(birthDates.get(p.playerId) ?? null, year);
		return { ...rest, potentialStars: prospectStars(p, age) };
	});
}

// --- database ---------------------------------------------------------------------------------

/** Rows per insert statement (at most 26 columns, far below the 65k parameters). */
const INSERT_CHUNK = 500;

function* chunks<T>(rows: readonly T[]): Generator<T[]> {
	for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
		yield rows.slice(i, i + INSERT_CHUNK);
	}
}

/** Takes the retired players out of the game; each must still be active, else it throws. */
async function writeRetired(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	retired: readonly RetiredPlayer[],
): Promise<void> {
	if (retired.length === 0) return;
	const ids = new Set(retired.map((p) => p.playerId));
	const idArray = `{${[...ids].join(",")}}`;
	const marked = await tx.execute(
		sql`update dugout_game_player_attributes set retired_season = ${seasonNo}
			where game_id = ${gameId} and player_id = any(${idArray}::int[])
				and retired_season is null
			returning player_id`,
	);
	if (marked.length !== retired.length) {
		throw new Error(
			`generations: ${marked.length} of ${retired.length} players retired`,
		);
	}
	await tx.execute(
		sql`delete from dugout_game_player_state
			where game_id = ${gameId} and player_id = any(${idArray}::int[])`,
	);
	// A saved lineup with a retired player is no longer valid; the formation stays on the coach row.
	const [lineup] = await tx
		.select({ starters: gameLineup.starters, bench: gameLineup.bench })
		.from(gameLineup)
		.where(sql`${gameLineup.gameId} = ${gameId}`);
	if (lineup && [...lineup.starters, ...lineup.bench].some((p) => ids.has(p))) {
		await tx.execute(
			sql`delete from dugout_game_lineup where game_id = ${gameId}`,
		);
	}
	for (const chunk of chunks(retired)) {
		await tx.insert(gameGeneration).values(
			chunk.map((p) => ({
				gameId,
				seasonNo,
				kind: "retired" as const,
				...p,
			})),
		);
	}
}

/** Creates the academy players with their attributes and ledger rows; returns them with their ids. */
async function writeJoined(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	joined: readonly JoinedPlayer[],
	clubs: ReadonlyMap<number, { country: string }>,
): Promise<{ playerId: number; clubId: number }[]> {
	const out: { playerId: number; clubId: number }[] = [];
	for (const chunk of chunks(joined)) {
		const people = chunk.map((p) => {
			const club = clubs.get(p.clubId);
			if (!club) {
				throw new Error(`generations: club ${p.clubId} is not in the world`);
			}
			return academyPlayerRow(gameId, seasonNo, p, club.country);
		});
		const created = await tx
			.insert(player)
			.values(people)
			.returning({ id: player.id, sourceKey: player.sourceKey });
		const idOf = new Map(created.map((r) => [r.sourceKey, r.id]));
		const players = chunk.map((p, i) => {
			const person = people[i];
			const playerId = person && idOf.get(person.sourceKey);
			if (!playerId) {
				throw new Error(
					`generations: no player ${academySourceKey(gameId, seasonNo, p)}`,
				);
			}
			return { ...p, playerId, name: person.name };
		});
		await tx
			.insert(gamePlayerAttributes)
			.values(players.map((p) => attributeRow(gameId, p)));
		await tx.insert(gameGeneration).values(
			players.map((p) => ({
				gameId,
				seasonNo,
				playerId: p.playerId,
				clubId: p.clubId,
				kind: "joined" as const,
				age: p.age,
				overall: p.overall,
				potential: p.potential,
				startValues: startTenths(p.values),
			})),
		);
		for (const { playerId, clubId } of players) out.push({ playerId, clubId });
	}
	return out;
}

/**
 * The summer of the generations before season `seasonNo`, inside the transaction of the season
 * start: after the new competitions (the tiers and countries) and before the windows. Rated appearances come from
 * the development rows of the finished season (a club of the European pool: withPoolRegulars), injuries from the stored states. Writes the
 * retirements, the academy players and one `generations` message for the club the human holds now, in
 * a constant number of queries. The caller's position guard makes a repeat throw `roundMoved`; the
 * unique source key and the ledger's primary key reject a second run. `position` = the season's start
 * position (seasonStartOf).
 */
export async function runGenerations(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	position: number,
): Promise<{ retired: number; joined: number }> {
	const seasonYear = seasonYearOf(seasonNo);
	const poolClubs = await loadPoolClubs(tx, gameId);
	const clubs = new Map<number, { tier: number; country: string }>([
		...(await loadLeagueClubs(tx, gameId, seasonNo)),
		...poolClubs,
	]);
	const squads = await loadGameSquads(tx, gameId);
	const birthDates = await loadBirthDates(tx, gameId);
	const states = await loadPlayerStates(tx, gameId);
	const seedKeys = await loadSeedKeys(tx, gameId);
	const apps = await tx.execute<{ player_id: number; rated_apps: number }>(
		sql`select player_id, rated_apps from dugout_game_player_development
			where game_id = ${gameId} and season_no = ${seasonNo - 1}`,
	);
	const plan = planGenerations({
		clubs: [...clubs].map(([clubId, { tier }]) => ({ clubId, tier })),
		squads,
		ages: new Map(
			[...birthDates].map(([id, date]) => [id, ageAt(date, seasonYear)]),
		),
		ratedApps: withPoolRegulars(
			new Map(apps.map((r) => [Number(r.player_id), Number(r.rated_apps)])),
			squads,
			poolClubs.keys(),
		),
		injuredFor: new Map([...states].map(([id, s]) => [id, s.injuredFor])),
		seasonYear,
		seedOf: (stream, id) =>
			deriveSeed(
				gameId,
				stream,
				seasonNo,
				stream === STREAM_RETIREMENT ? (seedKeys.get(id) ?? id) : id,
			),
	});
	await writeRetired(tx, gameId, seasonNo, plan.retired);
	const joined = await writeJoined(tx, gameId, seasonNo, plan.joined, clubs);
	await insertMessage(tx, gameId, {
		...generationsMessage(
			await loadHumanClubId(tx, gameId),
			joined,
			plan.retired,
		),
		seasonNo,
		position,
	});
	return { retired: plan.retired.length, joined: joined.length };
}
