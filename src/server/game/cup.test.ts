import { describe, expect, it } from "vitest";

import { cupBonus } from "~/engine/board-goal";
import { cupWinner } from "~/engine/league-cup";
import { CALENDAR, LEAGUE_CUP_ID, stepOfRound } from "~/engine/world-calendar";
import {
	type CupFinal,
	type CupLeagueFixture,
	cupClubsByTier,
	cupFinalWinner,
	cupKickoff,
	cupRoundMatches,
	cupSourceKey,
	cupTrophyBonus,
} from "./cup";

const DAY = 86_400_000;
const START = Date.UTC(2024, 7, 1);

/** One fixture per round of a league of `clubs` (ids from `first`) and `rounds` rounds, a week apart. */
const league = (
	tier: number,
	competitionSeasonId: number,
	first: number,
	clubs: number,
	rounds: number,
): CupLeagueFixture[] => {
	const out: CupLeagueFixture[] = [];
	for (let r = 1; r <= rounds; r++) {
		for (let i = 0; i < clubs; i += 2) {
			out.push({
				tier,
				competitionSeasonId,
				round: r,
				kickoffAt: new Date(
					START + (stepOfRound(r, rounds) - 1) * 7 * DAY + tier * 3_600_000,
				),
				homeClubId: first + i,
				awayClubId: first + i + 1,
			});
		}
	}
	return out;
};

const world = (): CupLeagueFixture[] => [
	...league(1, 39, 100, 20, 38),
	...league(2, 40, 200, 24, 46),
	...league(3, 41, 300, 24, 46),
	...league(4, 42, 400, 24, 46),
	// A pool group: never in the cup.
	...league(5, 900001, 500, 24, 46),
];

describe("cupClubsByTier", () => {
	it("collects the clubs of tiers 1-4 from the league fixtures, without the pool", () => {
		const byTier = cupClubsByTier(world());
		expect([...byTier.keys()].sort()).toEqual([1, 2, 3, 4]);
		expect(byTier.get(1)).toHaveLength(20);
		expect(byTier.get(4)).toHaveLength(24);
	});
});

describe("cupKickoff", () => {
	it("halfway between the league step of the slot and the next one", () => {
		const fixtures = world();
		for (const [i, after] of CALENDAR.cupSlots(LEAGUE_CUP_ID).entries()) {
			const at = cupKickoff(fixtures, i + 1).getTime();
			const before = Math.max(
				...fixtures
					.filter((f) => f.tier <= 4)
					.map((f) => f.kickoffAt.getTime())
					.filter((t) => t <= START + (after - 1) * 7 * DAY + 5 * 3_600_000),
			);
			expect(at).toBeGreaterThan(before);
			expect(at).toBeLessThan(START + after * 7 * DAY);
		}
		expect(() => cupKickoff(fixtures, 8)).toThrow();
		expect(() => cupKickoff([], 1)).toThrow();
	});
});

describe("cupRoundMatches", () => {
	const clubsByTier = cupClubsByTier(world());
	const kickoffAt = new Date(START);
	const roundOf = (
		round: number,
		previous: Parameters<typeof cupRoundMatches>[0]["previous"],
	) =>
		cupRoundMatches({
			gameId: 7,
			seasonNo: 2,
			round,
			clubsByTier,
			previous,
			kickoffAt,
		});
	/** Home wins every match (round 1) or penalties to the away club when `pens`. */
	const played = (matches: ReturnType<typeof roundOf>, pens = false) =>
		matches.map((m) => ({
			home: m.home,
			away: m.away,
			homeGoals: 1,
			awayGoals: pens ? 1 : 0,
			...(pens ? { penalties: { home: 3, away: 4 } } : {}),
		}));

	it("round 1: 28 matches of tiers 3-4 and 8 tier-2 clubs; stable keys", () => {
		const r1 = roundOf(1, []);
		expect(r1).toHaveLength(28);
		expect(roundOf(1, [])).toEqual(r1);
		const clubs = r1.flatMap((m) => [m.home, m.away]);
		expect(new Set(clubs).size).toBe(56);
		expect(clubs.filter((c) => c >= 200 && c < 300)).toHaveLength(8);
		expect(clubs.some((c) => c < 200)).toBe(false);
		expect(r1[0]?.sourceKey).toBe(cupSourceKey(7, 2, 1, r1[0]?.home ?? 0));
		expect(r1[0]?.sourceKey).toMatch(/^game:7:2:48:cup:1:\d+$/);
	});

	it("rounds 2-7: winners advance with the other clubs; every tier 1-4 club in round 1 or 2 once", () => {
		const r1 = roundOf(1, []);
		const r2 = roundOf(2, played(r1));
		expect(r2).toHaveLength(32);
		const r2Clubs = r2.flatMap((m) => [m.home, m.away]);
		const winners1 = played(r1).map(cupWinner);
		for (const w of winners1) expect(r2Clubs).toContain(w);
		const entered = [...r1.flatMap((m) => [m.home, m.away]), ...r2Clubs].filter(
			(c) => !winners1.includes(c),
		);
		expect(new Set(entered).size).toBe(92 - 28);
		expect(entered.length + 28).toBe(92);
		// Later rounds: penalties decide; counts halve to the final.
		let previous = roundOf(2, played(r1));
		const sizes = [previous.length];
		for (let round = 3; round <= 7; round++) {
			const results = played(previous, true);
			const next = roundOf(round, results);
			const clubs = next.flatMap((m) => [m.home, m.away]).sort();
			expect(clubs).toEqual(results.map(cupWinner).sort());
			sizes.push(next.length);
			previous = next;
		}
		expect(sizes).toEqual([32, 16, 8, 4, 2, 1]);
	});

	it("rounds 1-2 are seeded: no tier-4 pair and no tier-1 pair; the draw is stable", () => {
		const tierOf = (c: number) => Math.floor(c / 100);
		for (const gameId of [1, 2, 3, 4, 5]) {
			const at = (round: number, previous: ReturnType<typeof played>) =>
				cupRoundMatches({
					gameId,
					seasonNo: 1,
					round,
					clubsByTier,
					previous,
					kickoffAt,
				});
			const r1 = at(1, []);
			for (const m of r1) {
				expect(tierOf(m.home) === 4 && tierOf(m.away) === 4).toBe(false);
				expect(tierOf(m.home) === 2 && tierOf(m.away) === 2).toBe(false);
			}
			const r2 = at(2, played(r1));
			for (const m of r2) {
				expect(tierOf(m.home) === 1 && tierOf(m.away) === 1).toBe(false);
			}
			expect(at(2, played(r1))).toEqual(r2);
		}
	});

	it("throws when a previous match has no winner", () => {
		const r1 = roundOf(1, []);
		const level = played(r1).map((m) => ({ ...m, awayGoals: 1 }));
		expect(() => roundOf(2, level)).toThrow();
	});
});

describe("cupFinalWinner / cupTrophyBonus (league-cup p4)", () => {
	const final = (result: CupFinal["result"]): CupFinal => ({
		seasonNo: 1,
		fixtureId: 1,
		home: { clubId: 10, name: "Home" },
		away: { clubId: 20, name: "Away" },
		result,
	});
	const seats = [
		{ coachId: 1, clubId: 10, tier: 4 },
		{ coachId: 2, clubId: 20, tier: 1 },
		{ coachId: 3, clubId: 30, tier: null },
	];

	it("the winner comes from the goals, else the shootout; none before the final", () => {
		const level = {
			homeGoals: 1,
			awayGoals: 1,
			extraTime: true,
			homePens: 5,
			awayPens: 4,
		};
		expect(cupFinalWinner(final(level))).toBe(10);
		expect(cupFinalWinner(final({ ...level, homePens: 2 }))).toBe(20);
		expect(
			cupFinalWinner(
				final({ ...level, awayGoals: 2, homePens: null, awayPens: null }),
			),
		).toBe(20);
		expect(cupFinalWinner(final(null))).toBeNull();
	});

	it("gives the winner's coach 3 stakes of his league tier, without luck", () => {
		const won = (home: number, away: number) =>
			final({
				homeGoals: home,
				awayGoals: away,
				extraTime: false,
				homePens: null,
				awayPens: null,
			});
		// Tier 4: 200 x 0.01 x 3 = 6; tier 1 = cupBonus(1, LEAGUE_CUP_ID).
		expect(cupTrophyBonus(won(2, 0), seats)).toEqual({
			coachId: 1,
			clubId: 10,
			cupDelta: 6,
		});
		expect(cupTrophyBonus(won(0, 1), seats)).toEqual({
			coachId: 2,
			clubId: 20,
			cupDelta: cupBonus(1, LEAGUE_CUP_ID),
		});
		expect(cupTrophyBonus(final(null), seats)).toBeNull();
		expect(cupTrophyBonus(won(2, 0), [])).toBeNull();
		expect(() =>
			cupTrophyBonus(won(2, 0), [{ coachId: 1, clubId: 10, tier: null }]),
		).toThrow();
	});
});
