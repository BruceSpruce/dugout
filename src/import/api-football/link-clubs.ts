// Links the clubs of an openfootball league (its "generated" season version) to API-Football teams:
// `planClubLinks` matches them by voting over the regular-season fixtures (method of S-13) and is
// pure; `linkLeagueClubs` reads the downloaded files and writes club.api_id, logo_url and code.
// One transaction per league; a mapping that is not a bijection writes nothing.

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { eq, inArray, sql } from "drizzle-orm";

import { club } from "~/server/db/schema";
import { findCompetitionSeason } from "~/server/engine-input/competition-season";
import {
	type ExistingFixture,
	matchClubsByFixtures,
} from "../openfootball/match-clubs";
import { type Db, lockSeason } from "./load";
import {
	type ClubRow,
	type FixtureRow,
	normalizeFixtures,
	normalizeTeams,
} from "./normalize";

export type DbClub = { id: number; name: string; apiId: number | null };

export type ClubLink = {
	clubId: number;
	name: string;
	apiId: number;
	apiName: string;
	code: string | null;
	logoUrl: string | null;
	/** False when the club already carries this api_id (re-run). */
	changed: boolean;
};

export type ClubLinkInput = {
	apiFixtures: Pick<
		FixtureRow,
		"homeClubApiId" | "awayClubApiId" | "kickoffAt"
	>[];
	apiTeams: ClubRow[];
	existing: ExistingFixture[];
	/** Clubs of the existing fixtures. */
	clubs: DbClub[];
	/** Clubs outside the league that already hold one of the API team ids: apiId -> club id. */
	holders: Map<number, number>;
};

/** One link per club of the league; throws when the clubs cannot be linked one to one. */
export function planClubLinks(input: ClubLinkInput): ClubLink[] {
	const map = matchClubsByFixtures(
		input.apiFixtures.map((f) => ({
			homeKey: f.homeClubApiId,
			awayKey: f.awayClubApiId,
			kickoffAt: f.kickoffAt,
		})),
		input.existing,
	);
	const teams = new Map(input.apiTeams.map((t) => [t.apiId, t]));
	const clubs = new Map(input.clubs.map((c) => [c.id, c]));
	const problems: string[] = [];
	const links: ClubLink[] = [];
	for (const [apiId, clubId] of map) {
		const team = teams.get(apiId);
		const own = clubs.get(clubId);
		if (!team) {
			problems.push(`API team ${apiId} plays but is missing in teams.json`);
			continue;
		}
		if (!own) {
			problems.push(`club ${clubId} is not loaded`);
			continue;
		}
		if (own.apiId !== null && own.apiId !== apiId)
			problems.push(
				`${own.name} (club ${clubId}) already has api_id ${own.apiId}, matched ${apiId} (${team.name})`,
			);
		const holder = input.holders.get(apiId);
		if (holder !== undefined && holder !== clubId)
			problems.push(
				`api_id ${apiId} (${team.name}) is held by club ${holder}, matched ${own.name} (club ${clubId})`,
			);
		links.push({
			clubId,
			name: own.name,
			apiId,
			apiName: team.name,
			code: team.code ?? null,
			logoUrl: team.logoUrl ?? null,
			changed: own.apiId !== apiId,
		});
	}
	if (problems.length > 0)
		throw new Error(`club linking failed: ${problems.join("; ")}`);
	return links.sort((a, b) => a.name.localeCompare(b.name));
}

async function readRaw(path: string): Promise<{ response?: unknown }> {
	return JSON.parse(await readFile(path, "utf8")) as { response?: unknown };
}

export type LinkLeagueResult = {
	league: number;
	/** Clubs of the "generated" version. */
	clubs: number;
	links: ClubLink[];
};

export async function linkLeagueClubs(
	db: Db,
	league: number,
	season: number,
	dataDir: string,
): Promise<LinkLeagueResult> {
	const root = join(dataDir, String(league), String(season));
	const apiTeams = normalizeTeams(await readRaw(join(root, "teams.json")));
	const apiFixtures = normalizeFixtures(
		await readRaw(join(root, "fixtures.json")),
	);

	return db.transaction(async (tx) => {
		await lockSeason(tx, league, season);
		const csId = await findCompetitionSeason(tx, league, season, "generated");
		if (csId === undefined)
			throw new Error(
				`League ${league} season ${season} has no generated version; run npm run open:load first`,
			);
		const existing = await tx.execute<{
			home_club_id: number;
			away_club_id: number;
			kickoff_at: string | Date;
		}>(
			sql`select home_club_id, away_club_id, kickoff_at from dugout_fixture
				where competition_season_id = ${csId}`,
		);
		const clubIds = [
			...new Set(existing.flatMap((f) => [f.home_club_id, f.away_club_id])),
		];
		const clubs =
			clubIds.length === 0
				? []
				: await tx
						.select({ id: club.id, name: club.name, apiId: club.apiId })
						.from(club)
						.where(inArray(club.id, clubIds));
		const teamIds = apiTeams.map((t) => t.apiId);
		const holderRows =
			teamIds.length === 0
				? []
				: await tx
						.select({ id: club.id, apiId: club.apiId })
						.from(club)
						.where(inArray(club.apiId, teamIds));
		const holders = new Map<number, number>();
		for (const h of holderRows)
			if (h.apiId !== null) holders.set(h.apiId, h.id);

		const links = planClubLinks({
			apiFixtures,
			apiTeams,
			existing: existing.map((f) => ({
				homeClubId: f.home_club_id,
				awayClubId: f.away_club_id,
				kickoffAt: new Date(f.kickoff_at),
			})),
			clubs,
			holders,
		});
		for (const l of links) {
			await tx
				.update(club)
				// Keep an existing logo or code when teams.json has none.
				.set({
					apiId: l.apiId,
					logoUrl: sql`coalesce(${l.logoUrl}, ${club.logoUrl})`,
					code: sql`coalesce(${l.code}, ${club.code})`,
				})
				.where(eq(club.id, l.clubId));
		}
		return { league, clubs: clubs.length, links };
	});
}
