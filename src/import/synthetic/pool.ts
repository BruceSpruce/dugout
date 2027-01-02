// Generated leagues of the career world (non-league pools, Spanish tiers 3 and 4): pure builder of
// clubs, squads, coaches and fixtures per group.
// No DB, no framework; deterministic from the config and `taken` (names of clubs already in the database).
// scripts/pool-generate.ts writes the result idempotently by source_key.

import { createRng } from "~/engine/rng";
import { doubleRoundRobin } from "~/engine/schedule";
import { POOL_SEASON } from "../world/england";
import { EUROPE_POOL } from "../world/europe-pool";
import { GENERATED_GROUPS, type GeneratedGroup } from "../world/groups";
import {
	clubBases,
	type GeneratedCoach,
	type GeneratedPlayer,
	generateCoach,
	generateSquad,
} from "./generate";
import { type Country, POOL_CLUB_NAMES } from "./names";

/** First round is played on this day (a Saturday), 15:00 UTC; later rounds weekly. */
export const POOL_SEASON_START = "2024-08-10";
const KICKOFF_HOUR_UTC = 15;
const DAY_MS = 86_400_000;
/** Seed of the invented club names of a country. */
const NAME_SEED = 20240810;

const norm = (s: string) => s.trim().toLowerCase();

/**
 * `count` unique invented club names of the country, none equal (case-insensitive) to a name in `taken`.
 * Deterministic from `seed` and `taken`.
 */
export function poolClubNames(
	count: number,
	seed: number,
	taken: Set<string>,
	country: Country = "England",
): string[] {
	const blocked = new Set([...taken].map(norm));
	const all = [...(POOL_CLUB_NAMES[country] ?? [])];
	const rng = createRng(seed);
	for (let i = all.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		const a = all[i] as string;
		all[i] = all[j] as string;
		all[j] = a;
	}
	const out: string[] = [];
	for (const name of all) {
		if (blocked.has(norm(name))) continue;
		out.push(name);
		if (out.length === count) return out;
	}
	throw new Error(`Name pool exhausted: need ${count}, got ${out.length}`);
}

export type PoolClub = {
	nr: number;
	sourceKey: string;
	name: string;
	country: string;
	squad: GeneratedPlayer[];
	coach: GeneratedCoach;
};

export type PoolFixture = {
	sourceKey: string;
	round: number;
	kickoffAt: Date;
	homeNr: number;
	awayNr: number;
};

/** What the loader needs to know of a group. */
type PlanGroup = Pick<GeneratedGroup, "key" | "leagueApiId" | "name">;

export type PoolGroupPlan<Group extends PlanGroup = PlanGroup> = {
	group: Group;
	competition: {
		leagueApiId: number;
		season: number;
		name: string;
		country: string;
		startsOn: string;
		endsOn: string;
		squadSource: "generated";
	};
	clubs: PoolClub[];
	fixtures: PoolFixture[];
};

export function kickoffOf(round: number): Date {
	return new Date(
		Date.parse(`${POOL_SEASON_START}T00:00:00Z`) +
			(round - 1) * 7 * DAY_MS +
			KICKOFF_HOUR_UTC * 3_600_000,
	);
}

/** A club with its squad and coach, all drawn from its key. */
function buildClub(input: {
	key: string;
	nr: number;
	name: string;
	country: string;
	base: number;
	/** Matches of the club that give its players their minutes. */
	rounds: number;
}): PoolClub {
	const { nr, name, country, base, rounds } = input;
	const sourceKey = `${input.key}:${nr}`;
	const of = { clubKey: sourceKey, country, season: POOL_SEASON };
	return {
		nr,
		sourceKey,
		name,
		country,
		squad: generateSquad({ ...of, base, clubMatches: rounds }),
		coach: generateCoach(of),
	};
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Club names per group: the configured ones, or invented names drawn once per country and dealt in
 * the order of the groups. An invented name never equals a configured one, whether or not its club
 * is in the database already.
 */
function groupClubNames(
	groups: readonly GeneratedGroup[],
	taken: Set<string>,
): Map<GeneratedGroup, readonly string[]> {
	const out = new Map<GeneratedGroup, readonly string[]>();
	const invented = new Map<Country, GeneratedGroup[]>();
	const blocked = new Set(taken);
	for (const g of groups) {
		if (g.clubNames) {
			if (g.clubNames.length !== g.size)
				throw new Error(
					`Group ${g.key}: ${g.clubNames.length} club names, expected ${g.size}`,
				);
			out.set(g, g.clubNames);
			for (const name of g.clubNames) blocked.add(name);
		} else {
			invented.set(g.country, [...(invented.get(g.country) ?? []), g]);
		}
	}
	for (const [country, own] of invented) {
		const count = own.reduce((sum, g) => sum + g.size, 0);
		const names = poolClubNames(count, NAME_SEED, blocked, country);
		let from = 0;
		for (const g of own) {
			out.set(g, names.slice(from, from + g.size));
			from += g.size;
		}
	}
	return out;
}

/**
 * Every group with its clubs (strength ramp by club number), squads, coaches and fixtures. Squads and
 * coaches are drawn from the club key and fixtures from the group's seed, so a group does not change
 * with the groups around it.
 */
export function buildPool(
	taken: Set<string> = new Set(),
	groups: readonly GeneratedGroup[] = GENERATED_GROUPS,
): PoolGroupPlan<GeneratedGroup>[] {
	const names = groupClubNames(groups, taken);
	return groups.map((group) => {
		const { key, country, size, strengthSpread = 1 } = group;
		const rounds = 2 * (size - 1);
		const keys = Array.from({ length: size }, (_, i) => `${key}:${i + 1}`);
		// Linear strength ramp +1.5 ... -1.5 by club number (no real table: ppg unknown), narrowed by
		// the spread of the group.
		const bases = clubBases(keys.map((clubKey) => ({ clubKey, ppg: null })));
		const clubs = keys.map((sourceKey, i) =>
			buildClub({
				key,
				nr: i + 1,
				name: names.get(group)?.[i] as string,
				country,
				base: (bases.get(sourceKey) ?? 0) * strengthSpread,
				rounds,
			}),
		);
		const fixtures: PoolFixture[] = doubleRoundRobin(
			clubs.map((c) => c.nr),
			group.seed,
		).map((m) => ({
			sourceKey: `${key}:${POOL_SEASON}:${m.round}:${m.homeClubId}`,
			round: m.round,
			kickoffAt: kickoffOf(m.round),
			homeNr: m.homeClubId,
			awayNr: m.awayClubId,
		}));
		return {
			group,
			competition: {
				leagueApiId: group.leagueApiId,
				season: POOL_SEASON,
				name: group.name.en,
				country,
				startsOn: dayOf(kickoffOf(1)),
				endsOn: dayOf(kickoffOf(rounds)),
				squadSource: "generated",
			},
			clubs,
			fixtures,
		};
	});
}

/**
 * The European pool: 100 clubs of their own countries on one strength ramp, without fixtures. Their
 * names are fixed, so nothing depends on the clubs already in the database.
 */
export function buildEuropePool(): PoolGroupPlan {
	const { key, leagueApiId, name, country, rounds, strengthSpread } =
		EUROPE_POOL;
	const bases = clubBases(
		EUROPE_POOL.clubs.map((_, i) => ({ clubKey: `${i}`, ppg: null })),
	);
	return {
		group: { key, leagueApiId, name },
		competition: {
			leagueApiId,
			season: POOL_SEASON,
			name: name.en,
			country,
			startsOn: dayOf(kickoffOf(1)),
			endsOn: dayOf(kickoffOf(rounds)),
			squadSource: "generated",
		},
		clubs: EUROPE_POOL.clubs.map((c, i) =>
			buildClub({
				key,
				nr: i + 1,
				name: c.name,
				country: c.country,
				base: (bases.get(`${i}`) ?? 0) * strengthSpread,
				rounds,
			}),
		),
		fixtures: [],
	};
}
