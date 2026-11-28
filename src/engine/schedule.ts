// Double round-robin schedule (circle method) and the fixtures of a career season.
// Pure module: no imports outside src/engine/.

import { createRng } from "./rng";

export type ScheduledMatch = {
	/** 1-based round. */
	round: number;
	homeClubId: number;
	awayClubId: number;
};

/** Longest run of home or away matches a club has in a schedule (one match per club per round). */
function longestStreak(matches: ScheduledMatch[], clubIds: number[]): number {
	const rounds = Math.max(...matches.map((m) => m.round));
	const seq = new Map<number, (boolean | undefined)[]>(
		clubIds.map((id) => [id, new Array<boolean | undefined>(rounds + 1)]),
	);
	for (const m of matches) {
		const h = seq.get(m.homeClubId);
		const a = seq.get(m.awayClubId);
		if (h) h[m.round] = true;
		if (a) a[m.round] = false;
	}
	let worst = 0;
	for (const s of seq.values()) {
		let run = 0;
		let last: boolean | undefined;
		for (let r = 1; r <= rounds; r++) {
			const v = s[r];
			run = v === last ? run + 1 : 1;
			last = v;
			worst = Math.max(worst, run);
		}
	}
	return worst;
}

/**
 * Double round-robin for an even number of clubs: 2(n-1) rounds of n/2 matches; every pair plays once
 * at home and once away, the second half mirrors the first (home and away swapped, rounds cyclically
 * shifted so that no club has more than 2 home or 2 away matches in a row, also across the halves).
 * Club order is shuffled deterministically from `seed`. Throws for an odd number of clubs.
 */
export function doubleRoundRobin(
	clubIds: number[],
	seed: number,
): ScheduledMatch[] {
	const n = clubIds.length;
	if (n < 2 || n % 2 !== 0)
		throw new Error(`doubleRoundRobin needs an even number of clubs, got ${n}`);

	const rng = createRng(seed);
	const t = [...clubIds];
	for (let i = t.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		const a = t[i] as number;
		t[i] = t[j] as number;
		t[j] = a;
	}

	const half: ScheduledMatch[] = [];
	for (let r = 0; r < n - 1; r++) {
		const arr = [
			t[n - 1] as number,
			...Array.from(
				{ length: n - 1 },
				(_, k) => t[(k + r) % (n - 1)] as number,
			),
		];
		for (let i = 0; i < n / 2; i++) {
			const a = arr[i] as number;
			const b = arr[n - 1 - i] as number;
			const aHome = i === 0 ? r % 2 === 0 : i % 2 === 0;
			half.push({
				round: r + 1,
				homeClubId: aHome ? a : b,
				awayClubId: aHome ? b : a,
			});
		}
	}

	let best: ScheduledMatch[] | undefined;
	for (let shift = 0; shift < Math.max(1, n - 1); shift++) {
		const mirror = half.map((m) => ({
			round: ((m.round - 1 - shift + (n - 1)) % (n - 1)) + n,
			homeClubId: m.awayClubId,
			awayClubId: m.homeClubId,
		}));
		const all = [...half, ...mirror];
		if (longestStreak(all, clubIds) <= 2) {
			best = all;
			break;
		}
	}
	if (!best) throw new Error(`No schedule with streaks <= 2 for ${n} clubs`);
	return best.sort((x, y) => x.round - y.round);
}

/** A match of a career season. */
export type SeasonScheduleMatch = {
	/** 1-based round. */
	round: number;
	/** Club ids. */
	home: number;
	away: number;
	kickoffAt: Date;
};

// Season 1 opens on 10 August 2024, 15:00 UTC, like the non-league pool
// (src/import/synthetic/pool.ts).
const FIRST_SEASON_YEAR = 2024;
const AUGUST = 7; // Date.UTC months are 0-based.
const OPENING_DAY = 10;
const KICKOFF_HOUR_UTC = 15;
const WEEK_MS = 7 * 86_400_000;

/**
 * Fixtures of one league in season `seasonNo` (1-based) of a career: a double round-robin from
 * `seed`, round 1 on 10 August of the season's year, later rounds weekly.
 */
export function seasonFixtures(
	clubIds: number[],
	seed: number,
	seasonNo: number,
): SeasonScheduleMatch[] {
	const opening = Date.UTC(
		FIRST_SEASON_YEAR + seasonNo - 1,
		AUGUST,
		OPENING_DAY,
		KICKOFF_HOUR_UTC,
	);
	return doubleRoundRobin(clubIds, seed).map((m) => ({
		round: m.round,
		home: m.homeClubId,
		away: m.awayClubId,
		kickoffAt: new Date(opening + (m.round - 1) * WEEK_MS),
	}));
}
