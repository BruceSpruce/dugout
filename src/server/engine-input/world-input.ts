// Engine input of the world reports: the leagues of the career world at season POOL_SEASON, those of
// England (REPORT_LEAGUES) or of the countries asked for (market, transfers and generations: both),
// one club per player as in the game, attributes from the source league's tier, the coaches' tactics
// and birth dates. Read-only.

import { sql } from "drizzle-orm";

import type { PlayerAttributes } from "~/engine/attributes";
import type {
	BackgroundGroup,
	BackgroundInput,
} from "~/engine/background-world";
import {
	type CareerCountry,
	careerLeagueOf,
	isMarketCountry,
} from "~/engine/career-leagues";
import type {
	DevelopmentLeague,
	DevelopmentReportInput,
} from "~/engine/development-report";
import type { CareerLeagueId } from "~/engine/season-transition";
import type { Tactic } from "~/engine/tactics";
import { computeTierAttributes } from "~/engine/tier-strength";
import type { Db } from "~/import/api-football/load";
import { POOL_SEASON } from "~/import/world/england";
import { EUROPE_POOL } from "~/import/world/europe-pool";
import {
	findCompetitionSeason,
	loadSeasonVersions,
	pickCompetitionSeason,
	type SquadSource,
} from "~/server/engine-input/competition-season";
import { loadSeasonInput } from "~/server/engine-input/season-input";
import { loadAcademyStandings } from "~/server/game/academy-standings";
import { computeSourceAttributes } from "~/server/game/player-attributes";
import { loadStartPlaces } from "~/server/game/start-places";
import { spanishClubDataOf } from "~/server/game/transition";
import {
	type GameCompetitionRow,
	POOL_TIER,
	REPORT_LEAGUES,
	START_COUNTRY,
	squadSourcesOf,
	WORLD_LEAGUES,
	worldSquads,
} from "~/server/game/world";

export type WorldInput = {
	input: DevelopmentReportInput;
	players: number;
	/** Players with a known birth date. */
	knownBirths: number;
};

/**
 * The world of a career's season 1; `source` picks the version of leagues 39-42 (every other league
 * uses its default version). `countries` (default START_COUNTRY alone) in the order of the registry;
 * with Spain also what its season end needs about the clubs. Throws when a league season is not
 * loaded.
 */
export async function loadWorldInput(
	db: Db,
	source?: SquadSource,
	opts: { countries?: readonly CareerCountry[] } = {},
): Promise<WorldInput> {
	const { countries } = opts;
	const world = countries
		? WORLD_LEAGUES.filter((l) => countries.includes(l.country))
		: REPORT_LEAGUES;
	const loaded = [];
	for (const { country, tier, leagueApiId } of world) {
		const id = await findCompetitionSeason(
			db,
			leagueApiId,
			POOL_SEASON,
			country === START_COUNTRY && tier !== POOL_TIER ? source : undefined,
		);
		const input = id === undefined ? null : await loadSeasonInput(db, id);
		if (!input) {
			throw new Error(`Season ${leagueApiId}/${POOL_SEASON} not loaded`);
		}
		loaded.push({
			...input,
			tier,
			leagueApiId: leagueApiId as CareerLeagueId,
			competitionSeasonId: id as number,
		});
	}
	// One club per player, as in the game; attributes from the source league's tier.
	const clubOf = worldSquads(
		loaded.flatMap((l) =>
			l.players.map((p) => ({
				playerId: p.playerId,
				clubId: p.clubId,
				tier: l.tier,
				minutes: p.minutes,
				rating: p.ratingMinutes,
			})),
		),
		loaded.flatMap((l) => l.clubs),
	);
	const squads = new Map<number, PlayerAttributes[]>();
	const tactics = new Map<number, Tactic>();
	const leagues: DevelopmentLeague[] = [];
	for (const l of loaded) {
		for (const c of l.clubs) squads.set(c.clubId, []);
		for (const p of computeTierAttributes(
			l.players,
			l.tier,
			l.strengthOffset,
		)) {
			if (clubOf.get(p.playerId) === p.clubId) squads.get(p.clubId)?.push(p);
		}
		for (const [clubId, tactic] of l.tactics ?? []) {
			tactics.set(clubId, tactic);
		}
		leagues.push({
			leagueApiId: l.leagueApiId,
			tier: l.tier,
			clubs: l.clubs.map((c) => ({ clubId: c.clubId, name: c.name })),
			model: l.model,
		});
	}

	const ids = [...clubOf.keys()];
	const birthDates = await loadBirths(db, ids);
	const spanishLeagues = loaded.filter(
		(l) => careerLeagueOf(l.leagueApiId).country === "Spain",
	);
	const spanish = spanishLeagues.flatMap((l) => l.clubs);
	return {
		input: {
			leagues,
			squads,
			tactics,
			birthDates,
			...(spanish.length > 0
				? {
						spain: {
							...(await loadSpanishClubData(db, spanish)),
							startPlaces: await loadStartPlaces(db, spanishLeagues),
						},
					}
				: {}),
		},
		players: ids.length,
		knownBirths: [...birthDates.values()].filter((b) => b !== null).length,
	};
}

/** The groups of the background report: every league outside the market, then the European pool. */
const BACKGROUND_LEAGUES = WORLD_LEAGUES.filter(
	(l) => !isMarketCountry(l.country),
);

/**
 * The background of a career's season 1: the leagues outside the market and the European pool, with
 * the attributes a career gives them next to league 39 of `source` (computeSourceAttributes over the
 * squad sources of the whole world, so a player of two leagues is where he is in a career). `source`
 * "generated": a world without an API key, every league generated; "api": leagues 39-42 with real
 * squads; any other league, and all without `source`, in its default version. Throws when a league
 * season is not loaded.
 */
export async function loadBackgroundInput(
	db: Db,
	source?: SquadSource,
): Promise<{
	input: BackgroundInput;
	players: number;
	knownBirths: number;
	/** What the squads of every group are, for the header of the report. */
	sources: string[];
}> {
	const ids = new Map<number, number>();
	const rows: GameCompetitionRow[] = [];
	for (const leagueApiId of [
		...WORLD_LEAGUES.map((l) => l.leagueApiId),
		EUROPE_POOL.leagueApiId,
	]) {
		const isPool = leagueApiId === EUROPE_POOL.leagueApiId;
		const league = isPool ? undefined : careerLeagueOf(leagueApiId);
		const picksVersion =
			source === "generated" ||
			(league?.country === START_COUNTRY && league.tier !== POOL_TIER);
		const versions = await loadSeasonVersions(db, leagueApiId, POOL_SEASON);
		const id = pickCompetitionSeason(
			versions,
			picksVersion ? source : undefined,
		);
		const version = versions.find((v) => v.id === id);
		if (!version) {
			throw new Error(`Season ${leagueApiId}/${POOL_SEASON} not loaded`);
		}
		ids.set(leagueApiId, version.id);
		rows.push({
			seasonNo: 1,
			stage: isPool ? "pool" : "league",
			ownerGameId: null,
			competitionSeasonId: version.id,
			leagueApiId,
			squadSource: version.squadSource,
		});
	}
	const world = squadSourcesOf(rows);
	const players = await computeSourceAttributes(
		db,
		world,
		(s) => s.background !== undefined,
	);
	const tactics = new Map<number, Tactic>();
	const groups: BackgroundGroup[] = [];
	const squads = new Map<number, PlayerAttributes[]>();
	for (const leagueApiId of [
		...BACKGROUND_LEAGUES.map((l) => l.leagueApiId),
		EUROPE_POOL.leagueApiId,
	]) {
		const input = await loadSeasonInput(db, ids.get(leagueApiId) as number);
		if (!input) throw new Error(`Season ${leagueApiId} not loaded`);
		const clubs = input.clubs.map((c) => ({ clubId: c.clubId, name: c.name }));
		for (const c of clubs) squads.set(c.clubId, []);
		if (leagueApiId === EUROPE_POOL.leagueApiId) {
			groups.push({ name: "pool", clubs, league: null });
			continue;
		}
		// The pool has no coaches in a career.
		for (const [clubId, tactic] of input.tactics ?? []) {
			tactics.set(clubId, tactic);
		}
		const { country, tier } = careerLeagueOf(leagueApiId);
		groups.push({
			name: country,
			clubs,
			league: {
				leagueApiId: leagueApiId as CareerLeagueId,
				tier,
				clubs,
				model: input.model,
			},
		});
	}
	for (const p of players) squads.get(p.clubId)?.push(p);
	const births = await loadBirths(
		db,
		players.map((p) => p.playerId),
	);
	return {
		input: {
			groups,
			squads,
			tactics,
			birthDates: births,
			standings: await loadAcademyStandings(db, world),
		},
		players: players.length,
		knownBirths: [...births.values()].filter((b) => b !== null).length,
		sources: world.flatMap((s) => {
			if (s.background === undefined) return [];
			const id = [...ids].find(([, cs]) => cs === s.competitionSeasonId)?.[0];
			const name = s.pool ? "pool" : careerLeagueOf(id as number).country;
			return [`${name} ${s.background} −${s.strengthOffset}`];
		}),
	};
}

async function loadBirths(
	db: Db,
	ids: readonly number[],
): Promise<Map<number, string | null>> {
	const rows = await db.execute<{ id: number; birth_date: string | null }>(
		sql`select id, birth_date::text as birth_date from dugout_player
			where id = any(${`{${ids.join(",")}}`}::int[])`,
	);
	return new Map(rows.map((b) => [Number(b.id), b.birth_date]));
}

async function loadSpanishClubData(
	db: Db,
	clubs: { clubId: number; name: string }[],
) {
	const ids = clubs.map((c) => c.clubId);
	const rows = await db.execute<{ id: number; source_key: string | null }>(
		sql`select id, source_key from dugout_club
			where id = any(${`{${ids.join(",")}}`}::int[])`,
	);
	const keys = new Map(rows.map((r) => [Number(r.id), r.source_key]));
	return spanishClubDataOf(
		ids,
		clubs.map((c) => ({ ...c, sourceKey: keys.get(c.clubId) })),
	);
}
