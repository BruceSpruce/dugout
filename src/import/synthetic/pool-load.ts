// Write stage of the generated groups: one transaction per group, everything upserted by natural key
// (source_key / club_id / league+season+source), so a repeated run changes nothing.

import { and, eq, notInArray, sql } from "drizzle-orm";

import {
	club,
	coach,
	fixture,
	player,
	playerSeasonStats,
	squadMember,
} from "~/server/db/schema";
import {
	type Db,
	idMap,
	lockSeason,
	type TableCounts,
	upsert,
	upsertCompetitionSeason,
} from "../api-football/load";
import { fillGeneratedParams } from "../openfootball/load";
import type { PoolGroupPlan } from "./pool";

export type PoolLoadResult = {
	leagueApiId: number;
	clubs: TableCounts;
	players: TableCounts;
	fixtures: TableCounts;
};

const add = (a: TableCounts, b: TableCounts): TableCounts => ({
	inserted: a.inserted + b.inserted,
	updated: a.updated + b.updated,
});

/** Names of clubs that are not pool clubs: new pool names must differ from them. */
export async function takenClubNames(db: Db): Promise<Set<string>> {
	const rows = await db
		.select({ name: club.name })
		.from(club)
		.where(
			sql`${club.sourceKey} is null or ${club.sourceKey} not like 'pool:%'`,
		);
	return new Set(rows.map((r) => r.name));
}

export async function loadPoolGroup(
	db: Db,
	plan: PoolGroupPlan,
): Promise<PoolLoadResult> {
	const { leagueApiId, season } = plan.competition;
	return db.transaction(async (tx) => {
		await lockSeason(tx, leagueApiId, season);
		const compRes = await upsertCompetitionSeason(tx, plan.competition);
		const csId = idMap(compRes.rows, "leagueApiId").get(leagueApiId);
		if (csId === undefined)
			throw new Error(
				`competition_season ${leagueApiId}/${season} not written`,
			);
		await fillGeneratedParams(tx, leagueApiId, csId);

		// An existing pool club keeps its name (stable across reruns even if other clubs appear).
		const clubRes = await upsert(
			tx,
			club,
			plan.clubs.map((c) => ({
				sourceKey: c.sourceKey,
				name: c.name,
				country: c.country,
			})),
			["sourceKey"],
			{ keep: ["apiId", "code", "logoUrl", "name"] },
		);
		const clubIds = idMap<string>(clubRes.rows, "sourceKey");
		const clubId = (key: string) => {
			const id = clubIds.get(key);
			if (id === undefined) throw new Error(`Club ${key} was not written`);
			return id;
		};

		await tx
			.insert(coach)
			.values(
				plan.clubs.map((c) => ({
					clubId: clubId(c.sourceKey),
					firstName: c.coach.firstName,
					lastName: c.coach.lastName,
					name: c.coach.name,
					nationality: c.coach.nationality,
					birthDate: c.coach.birthDate,
					formation: c.coach.formation,
				})),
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
			});

		let players: TableCounts = { inserted: 0, updated: 0 };
		for (const c of plan.clubs) {
			const cid = clubId(c.sourceKey);
			const playerRes = await upsert(
				tx,
				player,
				c.squad.map((g) => ({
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
				c.squad.map((g) => ({
					playerId: idOf(g.sourceKey),
					clubId: cid,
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
				c.squad.map((g) => ({
					competitionSeasonId: csId,
					playerId: idOf(g.sourceKey),
					clubId: cid,
					position: g.position,
				})),
				["competitionSeasonId", "playerId"],
			);
			const keepIds = c.squad.map((g) => idOf(g.sourceKey));
			await tx
				.delete(squadMember)
				.where(
					and(
						eq(squadMember.competitionSeasonId, csId),
						eq(squadMember.clubId, cid),
						notInArray(squadMember.playerId, keepIds),
					),
				);
			await tx
				.delete(playerSeasonStats)
				.where(
					and(
						eq(playerSeasonStats.competitionSeasonId, csId),
						eq(playerSeasonStats.clubId, cid),
						notInArray(playerSeasonStats.playerId, keepIds),
					),
				);
		}

		const nrToKey = new Map(plan.clubs.map((c) => [c.nr, c.sourceKey]));
		const keyOfNr = (nr: number) => {
			const k = nrToKey.get(nr);
			if (!k) throw new Error(`Unknown pool club nr ${nr}`);
			return k;
		};
		const fixtureRes = await upsert(
			tx,
			fixture,
			plan.fixtures.map((f) => ({
				sourceKey: f.sourceKey,
				competitionSeasonId: csId,
				round: f.round,
				kickoffAt: f.kickoffAt,
				status: "NS",
				homeClubId: clubId(keyOfNr(f.homeNr)),
				awayClubId: clubId(keyOfNr(f.awayNr)),
			})),
			["sourceKey"],
			{
				keep: [
					"apiId",
					"status",
					"homeGoals",
					"awayGoals",
					"homeGoalsHt",
					"awayGoalsHt",
				],
			},
		);
		const [stored] = await tx
			.select({ n: sql<number>`count(*)::int` })
			.from(fixture)
			.where(eq(fixture.competitionSeasonId, csId));
		if (stored?.n !== plan.fixtures.length)
			throw new Error(
				`Group ${plan.group.key}: ${stored?.n} fixtures in the database, expected ${plan.fixtures.length}; rolled back.`,
			);
		return {
			leagueApiId,
			clubs: clubRes.counts,
			players,
			fixtures: fixtureRes.counts,
		};
	});
}
