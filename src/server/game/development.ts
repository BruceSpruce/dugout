// Development of a career's world at the end of a season (S-07, FR-030/FR-039): with the write of
// write that ends the season (the play-off final -> CALENDAR.SEASON_END_POSITION) every player of the game gets developPlayer deltas (age, season ratings, his
// club's coach, the user's training focus for his club), stored in dugout_game_player_attributes,
// and the run is recorded in dugout_game_player_development. `developPlayers` and the row helpers
// are pure; developWorld is thin SQL around them.

import { and, eq, sql } from "drizzle-orm";
import {
	ATTRIBUTE_IDS,
	type AttributeId,
	aggregateAttributes,
	type PlayerAttributes,
	type PlayerAttributeValues,
} from "~/engine/attributes";
import { findCareerLeague } from "~/engine/career-leagues";
import {
	type PointsSpend,
	seasonSquadResultsByClub,
} from "~/engine/coach-points";
import { birthDateOrAssumed } from "~/engine/generations";
import { deriveSeed } from "~/engine/live-match";
import {
	ageAt,
	coachDevelopmentOffsets,
	DEVELOPING_ATTRIBUTES,
	developPlayer,
	STREAM_DEVELOPMENT,
	type TrainingFocus,
} from "~/engine/player-development";
import { createRng, hashString } from "~/engine/rng";
import { CALENDAR, lastLeagueStepOf } from "~/engine/world-calendar";
import { seasonYearOf } from "~/import/world/england";
import {
	gamePlayerAttributes,
	gamePlayerDevelopment,
	gameTransfer,
} from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { loadSeats, transferSums } from "./coach-ranking";
import { loadHumanSeasonClubs } from "./load-season";
import { loadGameSquads, withPotentials } from "./player-attributes";
import { focusShares, loadTrainingSteps } from "./training";
import { START_COUNTRY } from "./world";

export { seasonYearOf };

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
	/** Seed keys that replace the player id (loadSeedKeys); missing = the id. */
	seedKeys?: ReadonlyMap<number, number>;
	/** Rated appearances and average rating (tenths) of the season per player id; missing = none. */
	ratings: Map<number, SeasonRating>;
	/**
	 * Development coach offset per club id (rank of the coach's season result over the squad
	 * expectation in his league, developmentCoachOffsets); missing = 0, undefined = all 0.
	 */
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
			deriveSeed(
				input.gameId,
				STREAM_DEVELOPMENT,
				input.seasonNo,
				input.seedKeys?.get(p.playerId) ?? p.playerId,
			),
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
				potential: p.potential,
				overall: p.overall,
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

/** A register row of dugout_game_coach_match as the season result reads it. */
export type CoachMatchRow = {
	fixtureId: number;
	coachId: number;
	/** The club the coach led in the match. */
	clubId: number;
	step: number;
	expected: number;
	score: number;
	delta: number;
	/** A league match: counted in the season result (play-off rows are not). */
	league: boolean;
};

/**
 * Development coach offsets per club id of a season: each club's season result over the squad
 * part of the expected score (seasonSquadResultsByClub: the register rows played for that club,
 * by whichever coach, with each coach's own start points), ranked among the clubs of the same
 * league (coachDevelopmentOffsets). `seats` = the employed coaches (loadSeats), which name the
 * clubs and their leagues. Undefined in a career without start points (`seeded` false), as the
 * match effect; a club that plays in none of the season's leagues gets no entry (0). `spends` = the
 * paid training sessions and transfers of the season (loadSeasonSpends), taken off the points from
 * their step on.
 */
export function developmentCoachOffsets(input: {
	seats: {
		coach_id: number;
		club_id: number;
		competition_season_id: number | null;
		tier: number | null;
		seeded: boolean;
	}[];
	rows: CoachMatchRow[];
	startPoints: Map<number, number>;
	spends?: PointsSpend[];
}): Map<number, number> | undefined {
	if (!input.seats[0]?.seeded) return undefined;
	const leagueSeats = input.seats.flatMap((s) =>
		s.competition_season_id === null || s.tier === null
			? []
			: [
					{
						coachId: Number(s.coach_id),
						clubId: Number(s.club_id),
						league: Number(s.competition_season_id),
						tier: Number(s.tier),
					},
				],
	);
	const leagueClubs = new Set(leagueSeats.map((s) => s.clubId));
	const rows = input.rows.filter((r) => leagueClubs.has(r.clubId));
	const results = seasonSquadResultsByClub({
		rows,
		startPoints: new Map(
			rows.map((r) => [r.coachId, input.startPoints.get(r.coachId) ?? 0]),
		),
		tiers: new Map(leagueSeats.map((s) => [s.clubId, s.tier])),
		spends: input.spends,
	});
	return coachDevelopmentOffsets(
		leagueSeats.map((s) => ({
			clubId: s.clubId,
			league: s.league,
			seasonResult: results.get(s.clubId) ?? 0,
		})),
	);
}

/**
 * Points of every coach of the game at the start of `seasonNo`: greatest(0, seed_points + the
 * match deltas and the board, cup trophy and top-scorer bonuses of the earlier seasons - the cost of
 * their paid training sessions + the net of their transfers), as loadPointSums at that moment.
 */
export async function loadSeasonStartPoints(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<Map<number, number>> {
	const rows = await db.execute<{ coach_id: number; points: number }>(
		sql`select h.id as coach_id,
				greatest(0, h.seed_points + coalesce(m.delta, 0) + coalesce(b.delta, 0)
					- coalesce(t.cost, 0) + coalesce(x.delta, 0))::float8 as points
			from dugout_game_coach h
			left join (
				select coach_id, sum(delta) as delta from dugout_game_coach_match
				where game_id = ${gameId} and season_no < ${seasonNo}
				group by coach_id
			) m on m.coach_id = h.id
			left join (
				select coach_id, sum(goal_delta + move_delta + cup_delta + scorer_delta) as delta
				from dugout_game_coach_season
				where game_id = ${gameId} and season_no < ${seasonNo}
				group by coach_id
			) b on b.coach_id = h.id
			left join (
				select coach_id, sum(cost) as cost from dugout_game_training_session
				where game_id = ${gameId} and season_no < ${seasonNo}
				group by coach_id
			) t on t.coach_id = h.id
			left join ${transferSums(gameId, sql`and season_no < ${seasonNo}`)} x
				on x.coach_id = h.id
			where h.game_id = ${gameId}`,
	);
	return new Map(rows.map((r) => [Number(r.coach_id), Number(r.points)]));
}

/** Whether a match of a competition (its league api id) at position `step` is a league match. */
function isLeagueMatch(leagueApiId: number, step: number): boolean {
	const country = findCareerLeague(leagueApiId)?.country;
	return country !== undefined && CALENDAR.isLeaguePosition(step, country);
}

/** Register rows of `seasonNo` (both rows of every match). */
export async function loadSeasonCoachMatches(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<CoachMatchRow[]> {
	const rows = await db.execute<{
		fixture_id: number;
		coach_id: number;
		club_id: number;
		step: number;
		expected: number;
		score: number;
		delta: number;
		league_api_id: number;
	}>(
		sql`select m.fixture_id, m.coach_id, m.club_id, m.step, m.expected, m.score, m.delta,
				(select cs.league_api_id from dugout_fixture f
					join dugout_competition_season cs on cs.id = f.competition_season_id
					where f.id = m.fixture_id) as league_api_id
			from dugout_game_coach_match m
			where m.game_id = ${gameId} and m.season_no = ${seasonNo}`,
	);
	return rows.map((r) => ({
		fixtureId: Number(r.fixture_id),
		coachId: Number(r.coach_id),
		clubId: Number(r.club_id),
		step: Number(r.step),
		expected: Number(r.expected),
		score: Number(r.score),
		delta: Number(r.delta),
		// Only league positions of the match's country count (not its play-offs; a cup id has no country).
		league: isLeagueMatch(r.league_api_id, Number(r.step)),
	}));
}

/** A transfer as the point replay reads it. */
export type TransferPoints = {
	buyerCoachId: number;
	sellerCoachId: number;
	price: number;
	income: number;
	/** Paid before the matches of this position. */
	position: number;
};

/** The spends of transfers: the buyer's price and, as a negative amount, the seller's income. */
export const transferSpends = (transfers: TransferPoints[]): PointsSpend[] =>
	transfers.flatMap((t) => [
		{ coachId: t.buyerCoachId, step: t.position, amount: t.price },
		...(t.income === 0
			? []
			: [{ coachId: t.sellerCoachId, step: t.position, amount: -t.income }]),
	]);

/**
 * Points paid for training sessions, players and `kept` requests to leave in `seasonNo` (income of
 * sold players negative), at the positions they were paid at.
 */
export async function loadSeasonSpends(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<PointsSpend[]> {
	const rows = await db.execute<{
		coach_id: number;
		step: number;
		cost: number;
	}>(
		sql`select coach_id, step, cost from dugout_game_training_session
			where game_id = ${gameId} and season_no = ${seasonNo}
			union all
			select coach_id, position, cost from dugout_game_leave_request
			where game_id = ${gameId} and season_no = ${seasonNo} and decision = 'kept'`,
	);
	const x = gameTransfer;
	const transfers = await db
		.select({
			buyerCoachId: x.buyerCoachId,
			sellerCoachId: x.sellerCoachId,
			price: x.price,
			income: x.income,
			position: x.position,
		})
		.from(x)
		.where(and(eq(x.gameId, gameId), eq(x.seasonNo, seasonNo)));
	return [
		...rows.map((r) => ({
			coachId: Number(r.coach_id),
			step: Number(r.step),
			amount: Number(r.cost),
		})),
		...transferSpends(transfers),
	];
}

/** Postgres array literal of numbers (ids or values on the 0.1 grid). */
const pgArray = (xs: number[]) => `{${xs.join(",")}}`;

/** Rows per statement of the update and the history insert. */
const WRITE_CHUNK = 1000;

/**
 * Stores the developing attributes of the given players of a game (developedWriteValues: on the
 * 0.1 grid, all checked before the first update), in chunks. Shared by the season development and
 * the paid training.
 */
export async function writeAttributeValues(
	tx: DbOrTx,
	gameId: number,
	players: { playerId: number; values: PlayerAttributeValues }[],
): Promise<void> {
	// Checked as a whole before the first update: Postgres takes NaN in real[], so a bad value
	// would otherwise be stored without an error.
	const written = developedWriteValues(players);
	const t = gamePlayerAttributes;
	for (let i = 0; i < written.length; i += WRITE_CHUNK) {
		const chunk = written.slice(i, i + WRITE_CHUNK);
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
					(id) => sql`${pgArray(chunk.map((d) => d.values[id]))}::real[]`,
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
	}
}

/**
 * Birth date for the ages of every player of the game's world, or of the active squad of `clubId`
 * (birthDateOrAssumed: an unknown one is assumed, so never show it as a date).
 */
export async function loadBirthDates(
	db: DbOrTx,
	gameId: number,
	clubId?: number,
): Promise<Map<number, string>> {
	const rows = await db.execute<{ id: number; birth_date: string | null }>(
		sql`select p.id, p.birth_date::text as birth_date
			from dugout_game_player_attributes a
			join dugout_player p on p.id = a.player_id
			where a.game_id = ${gameId}${
				clubId === undefined
					? sql``
					: sql` and a.club_id = ${clubId} and a.retired_season is null`
			}`,
	);
	return new Map(
		rows.map((b) => [Number(b.id), birthDateOrAssumed(b.birth_date)]),
	);
}

/**
 * Seed keys of the players the game owns (its academy players) for the draws keyed by player: the
 * hash of the source key, as their ids differ when the same summer is played again. Everybody else
 * keeps his id.
 */
export async function loadSeedKeys(
	db: DbOrTx,
	gameId: number,
): Promise<Map<number, number>> {
	const rows = await db.execute<{ id: number; source_key: string | null }>(
		sql`select id, source_key from dugout_player where game_id = ${gameId}`,
	);
	return new Map(
		rows.flatMap((r) =>
			r.source_key === null ? [] : [[Number(r.id), hashString(r.source_key)]],
		),
	);
}

/** Draws and stores the potential of the players without one; returns all players with theirs. */
async function fillPotentials(
	tx: DbOrTx,
	input: Parameters<typeof withPotentials>[0],
): Promise<PlayerAttributes[]> {
	const players = withPotentials(input);
	const missing = new Set(
		input.players.flatMap((p) => (p.potential == null ? [p.playerId] : [])),
	);
	if (missing.size > 0) {
		const drawn = players.filter((p) => missing.has(p.playerId));
		await tx.execute(
			sql`update dugout_game_player_attributes a set potential = v.potential
				from unnest(
					${pgArray(drawn.map((p) => p.playerId))}::int[],
					${pgArray(drawn.map((p) => p.potential))}::real[]
				) as v(player_id, potential)
				where a.game_id = ${input.gameId} and a.player_id = v.player_id`,
		);
	}
	return players;
}

/**
 * Develops every active player of the game at the end of `seasonNo` and records it, after drawing
 * the potentials that are missing (careers older than the potentials); returns the number of
 * players. Run once, in the transaction of the write that moves the game to CALENDAR.SEASON_END_POSITION, after
 * the coach points (the position guard of writeRoundFinish makes a repeat roll back; the history's
 * primary key rejects a second run of the same season).
 */
export async function developWorld(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<number> {
	const squads = await loadGameSquads(tx, gameId);
	const birthDates = await loadBirthDates(tx, gameId);
	const players = await fillPotentials(tx, {
		gameId,
		seasonNo,
		players: [...squads.values()].flat(),
		birthDates,
	});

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
	// The human's current club (S-17 never moves him; null only if he were unemployed).
	const [human] = await tx.execute<{ club_id: number | null }>(
		sql`select club_id from dugout_game_coach where game_id = ${gameId} and is_human`,
	);
	const humanSeat = seats.find((s) => s.club_id === human?.club_id);
	const humanCountry =
		findCareerLeague(humanSeat?.league_api_id ?? -1)?.country ?? START_COUNTRY;
	const steps = await loadTrainingSteps(tx, gameId, seasonNo);

	const developed = developPlayers({
		gameId,
		seasonNo,
		players,
		birthDates,
		seedKeys: await loadSeedKeys(tx, gameId),
		ratings: new Map(
			ratings.map((r) => [
				Number(r.player_id),
				{
					apps: Number(r.apps),
					avgTenths: r.avg === null ? null : Number(r.avg),
				},
			]),
		),
		coachOffsets: developmentCoachOffsets({
			seats: [...seats],
			rows: await loadSeasonCoachMatches(tx, gameId, seasonNo),
			startPoints: await loadSeasonStartPoints(tx, gameId, seasonNo),
			spends: await loadSeasonSpends(tx, gameId, seasonNo),
		}),
		humanClubId: human && human.club_id !== null ? Number(human.club_id) : null,
		humanShares: focusShares(steps, lastLeagueStepOf(humanCountry)),
	});

	await writeAttributeValues(tx, gameId, developed);
	for (let i = 0; i < developed.length; i += WRITE_CHUNK) {
		await tx
			.insert(gamePlayerDevelopment)
			.values(developed.slice(i, i + WRITE_CHUNK).map((d) => d.history));
	}
	return developed.length;
}

/**
 * The players as written by writeAttributeValues: the developing attributes on the 0.1 grid.
 * Throws on the first non-finite player id or value, so a regression never reaches the database.
 */
export function developedWriteValues<
	T extends { playerId: number; values: PlayerAttributeValues },
>(developed: T[]): T[] {
	return developed.map((d) => {
		if (!Number.isFinite(d.playerId)) {
			throw new Error(`development: non-finite id for player ${d.playerId}`);
		}
		const values = { ...d.values };
		for (const id of DEVELOPING_ATTRIBUTES) {
			const v = Math.round(d.values[id] * 10) / 10;
			if (!Number.isFinite(v)) {
				throw new Error(
					`development: non-finite ${id} for player ${d.playerId} (${d.values[id]})`,
				);
			}
			values[id] = v;
		}
		return { ...d, values };
	});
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

/**
 * Development of the user's club of `seasonNo` (loadHumanSeasonClubs) from the history; empty when
 * there are no rows or he had no club that season.
 */
export async function loadDevelopment(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<DevelopmentRow[]> {
	// The human's club of that season (not his current one: he may have moved or be unemployed).
	const clubId = (await loadHumanSeasonClubs(db, gameId, seasonNo)).get(
		seasonNo,
	);
	if (clubId === undefined) return [];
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
			join dugout_player p on p.id = d.player_id
			join dugout_game_player_attributes a
				on a.game_id = d.game_id and a.player_id = d.player_id
			where d.game_id = ${gameId} and d.season_no = ${seasonNo} and d.club_id = ${clubId}`,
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
