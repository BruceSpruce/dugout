// Which leagues of the open data still have to be loaded (scripts/docker-setup.ts). Pure.

import { OPEN_LEAGUES } from "../openfootball/leagues";
import { POOL_GROUPS } from "../world/england";

/** Ids of the open leagues and pool groups that have no squads yet. */
export function missingLeagues(withSquads: ReadonlySet<number>): number[] {
	return [...OPEN_LEAGUES, ...POOL_GROUPS]
		.map((l) => l.leagueApiId)
		.filter((id) => !withSquads.has(id));
}
