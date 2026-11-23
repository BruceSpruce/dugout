// Non-league pool of the career world: pure builder of clubs, squads, coaches and fixtures per group.
// No DB, no framework; deterministic from the config and `taken` (names of clubs already in the database).
// scripts/pool-generate.ts writes the result idempotently by source_key.

import { createRng } from "~/engine/rng";
import { doubleRoundRobin } from "~/engine/schedule";
import {
	POOL_GROUP_SIZE,
	POOL_GROUPS,
	POOL_SEASON,
	type PoolGroup,
} from "../world/england";
import {
	clubBases,
	type GeneratedCoach,
	type GeneratedPlayer,
	generateCoach,
	generateSquad,
} from "./generate";
import { POOL_SUFFIXES, POOL_TOWNS } from "./names";

/** First round is played on this day (a Saturday), 15:00 UTC; later rounds weekly. */
export const POOL_SEASON_START = "2024-08-10";
const KICKOFF_HOUR_UTC = 15;
const DAY_MS = 86_400_000;
const POOL_SEED = 20240810;

const norm = (s: string) => s.trim().toLowerCase();

/**
 * `count` unique club names "<town> <suffix>", none equal (case-insensitive) to a name in `taken`.
 * Deterministic from `seed` and `taken`.
 */
export function poolClubNames(
	count: number,
	seed: number,
	taken: Set<string>,
): string[] {
	const blocked = new Set([...taken].map(norm));
	const all: string[] = [];
	for (const town of POOL_TOWNS)
		for (const suffix of POOL_SUFFIXES) all.push(`${town} ${suffix}`);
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
	country: "England";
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

export type PoolGroupPlan = {
	group: PoolGroup;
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

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/** Whole pool: every group with its clubs (strength ramp by club number), squads, coaches and fixtures. */
export function buildPool(
	taken: Set<string> = new Set(),
	groups: PoolGroup[] = POOL_GROUPS,
	size: number = POOL_GROUP_SIZE,
): PoolGroupPlan[] {
	const names = poolClubNames(groups.length * size, POOL_SEED, taken);
	const rounds = 2 * (size - 1);
	return groups.map((group, gi) => {
		const keys = Array.from(
			{ length: size },
			(_, i) => `pool:${group.group}:${i + 1}`,
		);
		// Linear strength ramp +1.5 ... -1.5 by club number (no real table: ppg unknown).
		const bases = clubBases(keys.map((clubKey) => ({ clubKey, ppg: null })));
		const clubs: PoolClub[] = keys.map((sourceKey, i) => ({
			nr: i + 1,
			sourceKey,
			name: names[gi * size + i] as string,
			country: "England",
			squad: generateSquad({
				clubKey: sourceKey,
				country: "England",
				base: bases.get(sourceKey) ?? 0,
				clubMatches: rounds,
				season: POOL_SEASON,
			}),
			coach: generateCoach({
				clubKey: sourceKey,
				country: "England",
				season: POOL_SEASON,
			}),
		}));
		const fixtures: PoolFixture[] = doubleRoundRobin(
			clubs.map((c) => c.nr),
			POOL_SEED + gi,
		).map((m) => ({
			sourceKey: `pool:${group.group}:${POOL_SEASON}:${m.round}:${m.homeClubId}`,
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
				country: group.country,
				startsOn: dayOf(kickoffOf(1)),
				endsOn: dayOf(kickoffOf(rounds)),
				squadSource: "generated",
			},
			clubs,
			fixtures,
		};
	});
}
