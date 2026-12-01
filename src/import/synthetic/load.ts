// Load stage of the synthetic squads: a coach for every club of a league and, for clubs without any
// squad_member in the season, a generated squad. One transaction per league; idempotent (generation
// is deterministic from the club key and every row is upserted by a natural key).

import { and, eq, inArray, notInArray, sql } from "drizzle-orm";

import { leagueTable } from "~/engine/club-strength";
import {
	club,
	coach,
	fixture,
	player,
	playerSeasonStats,
	squadMember,
} from "~/server/db/schema";
import {
	loadSeasonVersions,
	pickImportTarget,
} from "~/server/engine-input/competition-season";
import {
	type Db,
	idMap,
	lockSeason,
	type TableCounts,
	upsert,
} from "../api-football/load";
import { OPEN_SEASON, type OpenLeague } from "../openfootball/leagues";
import { clubBases, generateCoach, generateSquad } from "./generate";
import { COUNTRIES, type Country } from "./names";

export type SyntheticResult = {
	coaches: TableCounts;
	clubsGenerated: number;
	players: TableCounts;
	/** Clubs with at least one real (non-generated) squad member, left untouched. */
	skipped: number;
};

/**
 * ClubIds that get a generated squad: clubs without any real (non-generated) squad member.
 * A fully generated squad is regenerated in place (same 25 source keys), so tuning the model
 * and rerunning overwrites it; a club with real players (e.g. PL from the API) is never touched.
 */
export function squadTargets(
	clubs: { clubId: number; squadSize: number; realMembers: number }[],
): number[] {
	return clubs.filter((c) => c.realMembers === 0).map((c) => c.clubId);
}

function leagueCountry(league: OpenLeague): Country {
	const c = COUNTRIES.find((x) => x === league.country);
	if (!c) throw new Error(`No name pool for country "${league.country}"`);
	return c;
}

const add = (a: TableCounts, b: TableCounts): TableCounts => ({
	inserted: a.inserted + b.inserted,
	updated: a.updated + b.updated,
});

export async function loadSynthetic(
	db: Db,
	league: OpenLeague,
): Promise<SyntheticResult> {
	const country = leagueCountry(league);
	const season = OPEN_SEASON;

	return db.transaction(async (tx) => {
		await lockSeason(tx, league.leagueApiId, season);

		// The "generated" version (Premier League: its only, "api" one, topped up where squads are short).
		const comp = pickImportTarget(
			await loadSeasonVersions(tx, league.leagueApiId, season),
		);
		if (comp.id === undefined)
			throw new Error(
				`League ${league.code} (${league.leagueApiId}) season ${season} is not in the database; run npm run open:load first`,
			);
		const csId = comp.id;

		const fixtures = await tx
			.select({
				home: fixture.homeClubId,
				away: fixture.awayClubId,
				homeGoals: fixture.homeGoals,
				awayGoals: fixture.awayGoals,
			})
			.from(fixture)
			.where(eq(fixture.competitionSeasonId, csId));
		const clubIds = [...new Set(fixtures.flatMap((f) => [f.home, f.away]))];
		if (clubIds.length === 0)
			throw new Error(`League ${league.code} has no fixtures`);

		const clubs = await tx
			.select({ id: club.id, name: club.name, sourceKey: club.sourceKey })
			.from(club)
			.where(inArray(club.id, clubIds))
			.orderBy(club.id);
		const sizes = await tx
			.select({
				clubId: squadMember.clubId,
				n: sql<number>`count(*)::int`,
				real: sql<number>`count(*) filter (where ${player.sourceKey} is null or ${player.sourceKey} not like 'gen:%')::int`,
			})
			.from(squadMember)
			.innerJoin(player, eq(player.id, squadMember.playerId))
			.where(
				and(
					eq(squadMember.competitionSeasonId, csId),
					inArray(squadMember.clubId, clubIds),
				),
			)
			.groupBy(squadMember.clubId);
		const sizeOf = new Map(sizes.map((s) => [s.clubId, s.n]));
		const realOf = new Map(sizes.map((s) => [s.clubId, s.real]));

		// Real table from played results -> ppg in table order -> club bases.
		const results = fixtures.flatMap((f) =>
			f.homeGoals !== null && f.awayGoals !== null
				? [
						{
							homeClubId: f.home,
							awayClubId: f.away,
							homeGoals: f.homeGoals,
							awayGoals: f.awayGoals,
						},
					]
				: [],
		);
		const table = leagueTable(
			results,
			clubs.map((c) => ({ clubId: c.id, name: c.name })),
		);
		const keyOf = (c: { id: number; sourceKey: string | null }) =>
			c.sourceKey ?? `club:${c.id}`;
		const byId = new Map(clubs.map((c) => [c.id, c]));
		const hasResults = results.length > 0;
		const bases = clubBases(
			table.map((r) => {
				const c = byId.get(r.clubId);
				return {
					clubKey: c ? keyOf(c) : `club:${r.clubId}`,
					ppg: hasResults && r.played > 0 ? r.points / r.played : null,
				};
			}),
		);

		// Coaches for every club.
		// The shared upsert helper needs an id column; coach is keyed by club_id.
		const coachRows = await tx
			.insert(coach)
			.values(
				clubs.map((c) => {
					const g = generateCoach({ clubKey: keyOf(c), country, season });
					return {
						clubId: c.id,
						firstName: g.firstName,
						lastName: g.lastName,
						name: g.name,
						nationality: g.nationality,
						birthDate: g.birthDate,
						formation: g.formation,
					};
				}),
			)
			.onConflictDoUpdate({
				target: coach.clubId,
				set: {
					firstName: sql`excluded."first_name"`,
					lastName: sql`excluded."last_name"`,
					name: sql`excluded."name"`,
					nationality: sql`excluded."nationality"`,
					birthDate: sql`excluded."birth_date"`,
					formation: sql`excluded."formation"`,
				},
			})
			.returning({ inserted: sql<boolean>`(xmax = 0)` });
		const coachCounts: TableCounts = {
			inserted: coachRows.filter((r) => r.inserted).length,
			updated: coachRows.filter((r) => !r.inserted).length,
		};

		const targets = squadTargets(
			clubs.map((c) => ({
				clubId: c.id,
				squadSize: sizeOf.get(c.id) ?? 0,
				realMembers: realOf.get(c.id) ?? 0,
			})),
		);
		const partial = clubs.filter((c) => (realOf.get(c.id) ?? 0) > 0).length;

		let players: TableCounts = { inserted: 0, updated: 0 };
		for (const clubId of targets) {
			const c = byId.get(clubId);
			if (!c) continue;
			const clubKey = keyOf(c);
			const clubMatches = hasResults
				? results.filter(
						(r) => r.homeClubId === clubId || r.awayClubId === clubId,
					).length
				: fixtures.filter((f) => f.home === clubId || f.away === clubId).length;
			const squad = generateSquad({
				clubKey,
				country,
				base: bases.get(clubKey) ?? 0,
				clubMatches,
				season,
			});

			const playerRes = await upsert(
				tx,
				player,
				squad.map((g) => ({
					sourceKey: g.sourceKey,
					firstName: g.firstName,
					lastName: g.lastName,
					name: g.name,
					birthDate: g.birthDate,
					nationality: g.nationality,
					heightCm: g.heightCm,
				})),
				["sourceKey"],
				{ keep: ["apiId"] },
			);
			players = add(players, playerRes.counts);
			const ids = idMap<string>(playerRes.rows, "sourceKey");
			const idOf = (key: string): number => {
				const id = ids.get(key);
				if (id === undefined) throw new Error(`Player ${key} was not upserted`);
				return id;
			};

			await upsert(
				tx,
				playerSeasonStats,
				squad.map((g) => ({
					playerId: idOf(g.sourceKey),
					clubId,
					competitionSeasonId: csId,
					position: g.position,
					minutes: g.stats.minutes,
					rating: g.stats.rating,
					...g.stats.counters,
				})),
				["playerId", "clubId", "competitionSeasonId"],
			);
			await upsert(
				tx,
				squadMember,
				squad.map((g) => ({
					competitionSeasonId: csId,
					playerId: idOf(g.sourceKey),
					clubId,
					position: g.position,
				})),
				["competitionSeasonId", "playerId"],
			);

			// Drop rows of generated players no longer in the squad (e.g. after a smaller
			// SQUAD_MODEL), so the club keeps exactly the generated set. Player rows stay
			// (game_player_state may reference them).
			const keepIds = squad.map((g) => idOf(g.sourceKey));
			const stale = sql`${squadMember.playerId} in (select ${player.id} from ${player}
				where ${player.sourceKey} like 'gen:%')`;
			await tx
				.delete(squadMember)
				.where(
					and(
						eq(squadMember.competitionSeasonId, csId),
						eq(squadMember.clubId, clubId),
						notInArray(squadMember.playerId, keepIds),
						stale,
					),
				);
			await tx.delete(playerSeasonStats).where(
				and(
					eq(playerSeasonStats.competitionSeasonId, csId),
					eq(playerSeasonStats.clubId, clubId),
					notInArray(playerSeasonStats.playerId, keepIds),
					sql`${playerSeasonStats.playerId} in (select ${player.id} from ${player}
							where ${player.sourceKey} like 'gen:%')`,
				),
			);
		}

		return {
			coaches: coachCounts,
			clubsGenerated: targets.length,
			players,
			skipped: partial,
		};
	});
}
