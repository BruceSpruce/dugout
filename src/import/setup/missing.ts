// Which leagues of the open data still have to be loaded (scripts/docker-setup.ts). Pure.

import { OPEN_LEAGUES } from "../openfootball/leagues";
import { EUROPE_POOL } from "../world/europe-pool";
import { GENERATED_GROUPS } from "../world/groups";

/** Ids of the open leagues and generated groups (the European pool last) that have no squads yet. */
export function missingLeagues(withSquads: ReadonlySet<number>): number[] {
	return [...OPEN_LEAGUES, ...GENERATED_GROUPS, EUROPE_POOL]
		.map((l) => l.leagueApiId)
		.filter((id) => !withSquads.has(id));
}
