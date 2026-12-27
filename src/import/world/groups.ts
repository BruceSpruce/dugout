// Every league of the career world whose clubs, squads and fixtures come from the group generator
// (synthetic/pool.ts), over all countries. Pure config: no DB, no framework.

import type { Tier } from "../../engine/tier-strength";
import type { Country } from "../synthetic/names";
import { POOL_GROUPS } from "./england";
import { SPANISH_GROUPS } from "./spain";

export type GeneratedGroup = {
	/** Prefix of the source keys: <key>:<nr> of a club, <key>:<season>:<round>:<home nr> of a match. */
	key: string;
	/** API-Football league id, or one outside its range for a pool group. */
	leagueApiId: number;
	tier: Tier;
	country: Country;
	name: { pl: string; en: string };
	/** Number of clubs (even). */
	size: number;
	/**
	 * Share of the full strength ramp between the first and the last club, 0-1; missing = 1. The
	 * squads follow it, so the fitted parameters of the league must be fitted again after a change.
	 */
	strengthSpread?: number;
	/** Seed of the fixture list. */
	seed: number;
	/** Names of the clubs by number (`size` of them); without them the names are invented. */
	clubNames?: readonly string[];
};

/** England first; the order sets the ids on a fresh database and the invented names of a country. */
export const GENERATED_GROUPS: readonly GeneratedGroup[] = [
	...POOL_GROUPS,
	...SPANISH_GROUPS,
];
