// Which leagues of the open data still have to be loaded (scripts/docker-setup.ts). Pure.

import { OPEN_LEAGUES } from "../openfootball/leagues";
import { GENERATED_GROUPS } from "../world/groups";

/** Ids of the open leagues and generated groups that have no squads yet. */
export function missingLeagues(withSquads: ReadonlySet<number>): number[] {
	return [...OPEN_LEAGUES, ...GENERATED_GROUPS]
		.map((l) => l.leagueApiId)
		.filter((id) => !withSquads.has(id));
}
