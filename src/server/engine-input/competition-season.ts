// Squad versions of one (league, season): a "generated" version (S-14 generator) and an "api"
// version with real squads, ready for new games once it passed calibration (`ready_at`).
// `pickCompetitionSeason` / `pickImportTarget` are pure; `findCompetitionSeason` is the SQL layer.

import { sql } from "drizzle-orm";

import type { Db } from "~/import/api-football/load";

export const SQUAD_SOURCES = ["generated", "api"] as const;
export type SquadSource = (typeof SQUAD_SOURCES)[number];

export const isSquadSource = (s: string): s is SquadSource =>
	(SQUAD_SOURCES as readonly string[]).includes(s);

export type SeasonVersion = {
	id: number;
	squadSource: string;
	ready: boolean;
};

/**
 * Id of the version to read. Without `source`: the ready "api" version when there is one, else
 * "generated". With `source`: exactly that version. Undefined when it does not exist.
 */
export function pickCompetitionSeason(
	versions: SeasonVersion[],
	source?: SquadSource,
): number | undefined {
	if (source) return versions.find((v) => v.squadSource === source)?.id;
	const readyApi = versions.find((v) => v.squadSource === "api" && v.ready);
	return (
		readyApi?.id ?? versions.find((v) => v.squadSource === "generated")?.id
	);
}

/**
 * Version the openfootball loader and the squad generator write to: "generated" when it exists,
 * else the league's only version (the Premier League has just "api"), else a new "generated".
 */
export function pickImportTarget(versions: SeasonVersion[]):
	| SeasonVersion
	| {
			id: undefined;
			squadSource: "generated";
	  } {
	return (
		versions.find((v) => v.squadSource === "generated") ??
		(versions.length === 1 ? versions[0] : undefined) ?? {
			id: undefined,
			squadSource: "generated",
		}
	);
}

type Reader = Pick<Db, "execute">;

export async function loadSeasonVersions(
	db: Reader,
	league: number,
	season: number,
): Promise<SeasonVersion[]> {
	const rows = await db.execute<{
		id: number;
		squad_source: string;
		ready: boolean;
	}>(
		sql`select id, squad_source, ready_at is not null as ready from dugout_competition_season
			where league_api_id = ${league} and season = ${season} order by id`,
	);
	return rows.map((r) => ({
		id: r.id,
		squadSource: r.squad_source,
		ready: r.ready,
	}));
}

/** Id of the version to read (see `pickCompetitionSeason`); undefined when not loaded. */
export async function findCompetitionSeason(
	db: Reader,
	league: number,
	season: number,
	source?: SquadSource,
): Promise<number | undefined> {
	return pickCompetitionSeason(
		await loadSeasonVersions(db, league, season),
		source,
	);
}
