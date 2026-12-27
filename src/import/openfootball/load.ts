// Load stage of the openfootball import: writes one normalized league season to the database.
// A league already loaded from API-Football (fixtures with api_id) is only matched: openfootball
// club keys are stored in club.source_key. Otherwise rows are created, keyed by source_key.

import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";

import {
	type Db,
	idMap,
	lockSeason,
	type TableCounts,
	type Tx,
	upsert,
	upsertCompetitionSeason,
} from "~/import/api-football/load";
import { club, competitionSeason, fixture } from "~/server/db/schema";
import {
	loadSeasonVersions,
	pickImportTarget,
} from "~/server/engine-input/competition-season";
import { GENERATED_PARAMS, resolveGeneratedParams } from "./generated-params";
import { matchClubsByFixtures } from "./match-clubs";
import type { NormalizedOpenSeason } from "./normalize";

export type OpenLoadMode = "matched" | "created";

export function openLoadMode(input: {
	seasonExists: boolean;
	fixtures: number;
	withApiId: number;
}): OpenLoadMode {
	if (!input.seasonExists || input.fixtures === 0) return "created";
	if (input.withApiId === 0) return "created";
	if (input.withApiId === input.fixtures) return "matched";
	throw new Error(
		`Season has ${input.withApiId} of ${input.fixtures} fixtures with api_id: mixed sources, refusing to load.`,
	);
}

/** Club keys of this league file that already play in another league of the same season. */
export function clubKeyClashes(
	rows: Array<{ sourceKey: string | null; leagueApiId: number }>,
	ownLeagueApiId: number,
): string[] {
	return [
		...new Set(
			rows
				.filter((r) => r.sourceKey !== null && r.leagueApiId !== ownLeagueApiId)
				.map((r) => r.sourceKey as string),
		),
	].sort();
}

/**
 * The upsert keeps stored model params and sets them only on INSERT: fills the remaining nulls of a
 * generated version from the constants (fitted values win; a league outside the map stays null).
 */
export async function fillGeneratedParams(
	tx: Tx,
	leagueApiId: number,
	competitionSeasonId: number,
): Promise<void> {
	if (!GENERATED_PARAMS[leagueApiId]) return;
	const resolved = resolveGeneratedParams(leagueApiId, undefined);
	await tx
		.update(competitionSeason)
		.set({
			strengthBeta: sql`coalesce(${competitionSeason.strengthBeta}, ${resolved.strengthBeta})`,
			logBaseGoals: sql`coalesce(${competitionSeason.logBaseGoals}, ${resolved.logBaseGoals})`,
		})
		.where(eq(competitionSeason.id, competitionSeasonId));
}

export type OpenLoadResult =
	| { mode: "matched"; clubs: number }
	| {
			mode: "created";
			clubs: TableCounts;
			fixtures: TableCounts;
			skipped: number;
	  };

export async function loadOpenSeason(
	db: Db,
	n: NormalizedOpenSeason,
): Promise<OpenLoadResult> {
	return db.transaction(async (tx) => {
		const { leagueApiId, season } = n.competition;
		await lockSeason(tx, leagueApiId, season);
		// Existing version of the league (Premier League: its only, "api" one), else a new "generated".
		const target = pickImportTarget(
			await loadSeasonVersions(tx, leagueApiId, season),
		);
		const cs = target.id === undefined ? undefined : { id: target.id };
		let fixtures = 0;
		let withApiId = 0;
		if (cs) {
			const [c] = await tx
				.select({
					fixtures: sql<number>`count(*)::int`,
					withApiId: sql<number>`count(${fixture.apiId})::int`,
				})
				.from(fixture)
				.where(eq(fixture.competitionSeasonId, cs.id));
			fixtures = c?.fixtures ?? 0;
			withApiId = c?.withApiId ?? 0;
		}
		const mode = openLoadMode({
			seasonExists: !!cs,
			fixtures,
			withApiId,
		});

		if (mode === "matched" && cs) {
			const existing = await tx
				.select({
					homeClubId: fixture.homeClubId,
					awayClubId: fixture.awayClubId,
					kickoffAt: fixture.kickoffAt,
				})
				.from(fixture)
				.where(
					and(eq(fixture.competitionSeasonId, cs.id), isNotNull(fixture.apiId)),
				);
			const map = matchClubsByFixtures(n.fixtures, existing);
			for (const [sourceKey, clubId] of map) {
				await tx.update(club).set({ sourceKey }).where(eq(club.id, clubId));
			}
			return { mode: "matched", clubs: map.size } as const;
		}

		const clashRows = await tx
			.selectDistinct({
				sourceKey: club.sourceKey,
				leagueApiId: competitionSeason.leagueApiId,
			})
			.from(fixture)
			.innerJoin(
				competitionSeason,
				eq(competitionSeason.id, fixture.competitionSeasonId),
			)
			.innerJoin(
				club,
				or(eq(club.id, fixture.homeClubId), eq(club.id, fixture.awayClubId)),
			)
			.where(
				and(
					isNull(competitionSeason.gameId),
					eq(competitionSeason.season, season),
					ne(competitionSeason.leagueApiId, leagueApiId),
					inArray(
						club.sourceKey,
						n.clubs.map((c) => c.sourceKey),
					),
				),
			);
		const clashes = clubKeyClashes(clashRows, leagueApiId);
		if (clashes.length > 0)
			throw new Error(
				`Clubs of league ${leagueApiId} season ${season} already play in another league of the same season (same name?): ${clashes.join(", ")}`,
			);

		const compRes = await upsertCompetitionSeason(tx, {
			...n.competition,
			squadSource: target.squadSource,
		});
		const competitionSeasonId = idMap(compRes.rows, "leagueApiId").get(
			leagueApiId,
		);
		if (competitionSeasonId === undefined)
			throw new Error(
				`competition_season ${leagueApiId}/${season} not written`,
			);

		// Never an api version.
		if (target.squadSource === "generated")
			await fillGeneratedParams(tx, leagueApiId, competitionSeasonId);

		const clubRes = await upsert(
			tx,
			club,
			n.clubs.map((c) => ({
				sourceKey: c.sourceKey,
				name: c.name,
				country: c.country,
			})),
			["sourceKey"],
			{ keep: ["apiId", "code", "logoUrl", "name"] },
		);
		const clubIds = idMap<string>(clubRes.rows, "sourceKey");
		const need = (key: string) => {
			const id = clubIds.get(key);
			if (id === undefined) throw new Error(`Club ${key} was not written`);
			return id;
		};

		const fixtureRes = await upsert(
			tx,
			fixture,
			n.fixtures.map(({ homeKey, awayKey, ...rest }) => ({
				...rest,
				competitionSeasonId,
				homeClubId: need(homeKey),
				awayClubId: need(awayKey),
			})),
			["sourceKey"],
			{ keep: ["apiId"] },
		);
		const [stored] = await tx
			.select({ n: sql<number>`count(*)::int` })
			.from(fixture)
			.where(eq(fixture.competitionSeasonId, competitionSeasonId));
		if (stored?.n !== n.fixtures.length)
			throw new Error(
				`League ${leagueApiId} season ${season}: ${stored?.n} fixtures in the database after load, expected ${n.fixtures.length}; rolled back.`,
			);
		return {
			mode: "created",
			clubs: clubRes.counts,
			fixtures: fixtureRes.counts,
			skipped: n.skipped,
		} as const;
	});
}
