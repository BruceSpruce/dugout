import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { cupBonus } from "~/engine/board-goal";
import { careerLeagueOf } from "~/engine/career-leagues";
import { FA_CUP_ROUNDS } from "~/engine/fa-cup";
import {
	cupEntrants,
	cupRng,
	cupRoundDraw,
	cupWinner,
} from "~/engine/league-cup";
import {
	CALENDAR,
	COMMUNITY_SHIELD_ID,
	COPA_DEL_REY_ID,
	CUP_SLOTS,
	type CupId,
	calendarOf,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
	SUPERCOPA_ID,
	stepOfRound,
} from "~/engine/world-calendar";
import { seniorClubKeyOf } from "~/import/world/spain-clubs";
import { CareerSeason } from "~/test-kit/career-season";
import {
	CUP_DEFS,
	type CupFinal,
	type CupLeagueFixture,
	copaClubsOf,
	createSeasonOpener,
	cupCalendarFixtures,
	cupClubsByTier,
	cupFinalWinner,
	cupFirstRoundsDue,
	cupKickoff,
	cupRoundMatches,
	cupSourceKey,
	cupTrophyBonus,
	finishedFinalOf,
	firstLegsOf,
	firstSeasonPairs,
	loadCopaClubs,
	loadCupsPlayedAt,
	loadSuperCupPairs,
	seasonCupDelta,
	seasonStartOf,
	superCupPairs,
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
	country = "England",
): CupLeagueFixture[] => {
	const out: CupLeagueFixture[] = [];
	for (let r = 1; r <= rounds; r++) {
		for (let i = 0; i < clubs; i += 2) {
			out.push({
				country,
				tier,
				competitionSeasonId,
				round: r,
				kickoffAt: new Date(
					START +
						(stepOfRound(r, rounds, country) - 1) * 7 * DAY +
						tier * 3_600_000,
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
	// The pool groups: only in the FA Cup.
	...league(5, 900001, 500, 24, 46),
	...league(5, 900002, 600, 24, 46),
];

describe("cupClubsByTier", () => {
	it("collects the clubs of tiers 1-4 from the league fixtures, without the pool", () => {
		const byTier = cupClubsByTier(world());
		expect([...byTier.keys()].sort()).toEqual([1, 2, 3, 4]);
		expect(byTier.get(1)).toHaveLength(20);
		expect(byTier.get(4)).toHaveLength(24);
	});

	it("the FA Cup also reads the pool (tier 5)", () => {
		const byTier = cupClubsByTier(world(), FA_CUP_ID);
		expect([...byTier.keys()].sort()).toEqual([1, 2, 3, 4, 5]);
		expect(byTier.get(5)).toHaveLength(48);
	});
});

describe("a league of another country on the same tiers", () => {
	// Kickoffs between the English ones, so it would move a cup date if it counted.
	const foreign = [1, 2, 3, 4, 5].flatMap((tier) =>
		league(tier, 900 + tier, 1000 * tier, 24, 46, "Elsewhere").map((f) => ({
			...f,
			kickoffAt: new Date(f.kickoffAt.getTime() + 2 * DAY),
		})),
	);
	const both = [...foreign, ...world()];

	it("adds no participants to a cup", () => {
		for (const cup of [LEAGUE_CUP_ID, FA_CUP_ID] as const) {
			expect(cupClubsByTier(both, cup)).toEqual(cupClubsByTier(world(), cup));
		}
	});

	it("does not move a cup kickoff", () => {
		for (const cup of [LEAGUE_CUP_ID, FA_CUP_ID] as const) {
			const own = cupCalendarFixtures(world(), cup);
			const mixed = cupCalendarFixtures(both, cup);
			expect(mixed).toEqual(own);
			for (let round = 1; round <= CUP_DEFS[cup].rounds; round++) {
				expect(cupKickoff(mixed, cup, round)).toEqual(
					cupKickoff(own, cup, round),
				);
			}
		}
	});

	it("the kickoff fixtures leave the pool out", () => {
		const tiers = new Set(
			cupCalendarFixtures(world(), FA_CUP_ID).map((f) => f.tier),
		);
		expect([...tiers].sort()).toEqual([1, 2, 3, 4]);
	});
});

describe("CUP_DEFS", () => {
	it("one definition per cup id, rounds as the calendar slots", () => {
		expect(CUP_DEFS[LEAGUE_CUP_ID].id).toBe(LEAGUE_CUP_ID);
		expect(CUP_DEFS[FA_CUP_ID].id).toBe(FA_CUP_ID);
		expect(CUP_DEFS[LEAGUE_CUP_ID].rounds).toBe(
			CUP_SLOTS[LEAGUE_CUP_ID].length,
		);
		expect(CUP_DEFS[FA_CUP_ID].rounds).toBe(FA_CUP_ROUNDS);
		expect(CUP_DEFS[FA_CUP_ID].rounds).toBe(CUP_SLOTS[FA_CUP_ID].length);
		expect(CUP_DEFS[COPA_DEL_REY_ID]).toMatchObject({
			id: COPA_DEL_REY_ID,
			rounds: CUP_SLOTS[COPA_DEL_REY_ID].length,
			tiers: [1, 2, 3, 4],
			country: "Spain",
		});
		expect(CUP_DEFS[LEAGUE_CUP_ID].tiers).toEqual([1, 2, 3, 4]);
		expect(CUP_DEFS[FA_CUP_ID].tiers).toEqual([1, 2, 3, 4, 5]);
	});
});

describe("cupKickoff", () => {
	it("halfway between the league step of the slot and the next one", () => {
		const fixtures = world();
		for (const [i, after] of CALENDAR.cupSlots(LEAGUE_CUP_ID).entries()) {
			const at = cupKickoff(fixtures, LEAGUE_CUP_ID, i + 1).getTime();
			const before = Math.max(
				...fixtures
					.filter((f) => f.tier <= 4)
					.map((f) => f.kickoffAt.getTime())
					.filter((t) => t <= START + (after - 1) * 7 * DAY + 5 * 3_600_000),
			);
			expect(at).toBeGreaterThan(before);
			expect(at).toBeLessThan(START + after * 7 * DAY);
		}
		expect(() => cupKickoff(fixtures, LEAGUE_CUP_ID, 8)).toThrow();
		expect(() => cupKickoff([], LEAGUE_CUP_ID, 1)).toThrow();
		// The FA Cup kicks off after its own step, in the active calendar as in calendarOf(CUP_SLOTS).
		expect(() => cupKickoff(fixtures, FA_CUP_ID, 10)).toThrow();
		const full = calendarOf(CUP_SLOTS);
		for (const [i, after] of full.cupSlots(FA_CUP_ID).entries()) {
			const at = cupKickoff(fixtures, FA_CUP_ID, i + 1, full).getTime();
			expect(at).toBeGreaterThan(START + (after - 1) * 7 * DAY);
			expect(at).toBeLessThan(START + after * 7 * DAY);
			expect(cupKickoff(fixtures, FA_CUP_ID, i + 1).getTime()).toBe(at);
		}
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
		expect(r1[0]?.sourceKey).toBe(
			cupSourceKey(7, LEAGUE_CUP_ID, 2, 1, r1[0]?.home ?? 0),
		);
		expect(r1[0]?.sourceKey).toMatch(/^game:7:2:48:cup:1:\d+$/);
	});

	it("League Cup draws are the league-cup streams (byte-identical to before the registry)", () => {
		const r1 = roundOf(1, []);
		const tierOf = (c: number) => Math.floor(c / 100);
		const entrants = cupEntrants(1, clubsByTier, [], cupRng(7, 2, 1));
		expect(r1.map((m) => [m.home, m.away])).toEqual(
			cupRoundDraw(1, entrants, tierOf, cupRng(7, 2, 101)).map((p) => [
				p.home,
				p.away,
			]),
		);
	});

	it("FA Cup: Q of 32 pool clubs, keys with the cup id 45, R1 adds tiers 3-4 and the byes", () => {
		const fa = cupClubsByTier(world(), FA_CUP_ID);
		const at = (round: number, previous: ReturnType<typeof played>) =>
			cupRoundMatches({
				gameId: 7,
				seasonNo: 2,
				cup: FA_CUP_ID,
				round,
				clubsByTier: fa,
				previous,
				kickoffAt,
			});
		const q = at(1, []);
		expect(q).toHaveLength(16);
		expect(q.flatMap((m) => [m.home, m.away]).every((c) => c >= 500)).toBe(
			true,
		);
		expect(q[0]?.sourceKey).toMatch(/^game:7:2:45:cup:1:\d+$/);
		expect(at(1, [])).toEqual(q);
		const r1 = at(2, played(q));
		expect(r1).toHaveLength(40);
		const keys = new Set([...q, ...r1].map((m) => m.sourceKey));
		// A League Cup key never equals an FA Cup key.
		for (const m of roundOf(1, [])) expect(keys.has(m.sourceKey)).toBe(false);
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
		cup: LEAGUE_CUP_ID,
		seasonNo: 1,
		fixtureId: 1,
		home: { clubId: 10, name: "Home" },
		away: { clubId: 20, name: "Away" },
		homeLeagueApiId: null,
		awayLeagueApiId: null,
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

describe("seasonCupDelta (fa-cup p2)", () => {
	const won = (cup: CupFinal["cup"], fixtureId: number, home: number) => ({
		cup,
		seasonNo: 1,
		fixtureId,
		home: { clubId: home, name: "Home" },
		away: { clubId: 99, name: "Away" },
		homeLeagueApiId: null,
		awayLeagueApiId: null,
		result: {
			homeGoals: 1,
			awayGoals: 0,
			extraTime: false,
			homePens: null,
			awayPens: null,
		},
	});
	const seats = [{ coachId: 1, clubId: 10, tier: 2 }];

	it("a coach winning both cups gets the sum; each final alone its own bonus", () => {
		const lc = won(LEAGUE_CUP_ID, 1, 10);
		const fa = won(FA_CUP_ID, 2, 10);
		const both = [lc, fa];
		const sum = cupBonus(2, LEAGUE_CUP_ID) + cupBonus(2, FA_CUP_ID);
		expect(seasonCupDelta(fa, both, seats, new Set([1, 2]))?.cupDelta).toBe(
			sum,
		);
		// Repeated (idempotent): the same value from the same finals.
		expect(seasonCupDelta(fa, both, seats, new Set([1, 2]))?.cupDelta).toBe(
			sum,
		);
		expect(seasonCupDelta(lc, [lc], seats, new Set([1]))?.cupDelta).toBe(
			cupBonus(2, LEAGUE_CUP_ID),
		);
		// The League Cup final was won by the club under another coach: only the FA bonus.
		expect(seasonCupDelta(fa, both, seats, new Set([2]))?.cupDelta).toBe(
			cupBonus(2, FA_CUP_ID),
		);
		// The other cup won by another club: not added.
		expect(
			seasonCupDelta(
				fa,
				[won(LEAGUE_CUP_ID, 1, 20), fa],
				seats,
				new Set([1, 2]),
			)?.cupDelta,
		).toBe(cupBonus(2, FA_CUP_ID));
	});
});

describe("cupFirstRoundsDue (cup-draw-earlier)", () => {
	it("draws League Cup round 1 in the write reaching position 2", () => {
		expect(cupFirstRoundsDue(1, 2)).toEqual([LEAGUE_CUP_ID]);
		// a 38-round league pauses at 2: its write 1 -> 3 draws it
		expect(cupFirstRoundsDue(1, 3)).toEqual([LEAGUE_CUP_ID]);
		// fallback: a career saved at 2 before the change
		expect(cupFirstRoundsDue(2, 3)).toEqual([LEAGUE_CUP_ID]);
		expect(cupFirstRoundsDue(3, 4)).toEqual([]);
	});

	it("draws FA Cup round 1 in the write reaching position 14", () => {
		expect(cupFirstRoundsDue(13, 14)).toEqual([FA_CUP_ID]);
		expect(cupFirstRoundsDue(14, 15)).toEqual([FA_CUP_ID]);
		expect(cupFirstRoundsDue(12, 13)).toEqual([]);
		expect(cupFirstRoundsDue(15, 16)).toEqual([]);
	});

	it("draws nothing in a calendar without cups", () => {
		expect(cupFirstRoundsDue(1, 2, calendarOf({}))).toEqual([]);
	});
});

describe("Copa del Rey (copa-del-rey p1)", () => {
	const season = new CareerSeason();
	const SPAIN = [140, 141, 435, 436, 875, 876, 877, 878, 879];
	const refs = season.outcome().clubs;
	const keys = new Map(refs.map((c) => [c.clubId, c.sourceKey ?? null]));
	const reserves = new Set(
		refs.flatMap((c) =>
			seniorClubKeyOf(c.sourceKey ?? "") === undefined ? [] : [c.clubId],
		),
	);
	const byTier = new Map<number, number[]>();
	const places = new Map<number, { tier: number; position: number }>();
	const tiers = new Map<number, number>();
	for (const id of SPAIN) {
		const { tier } = careerLeagueOf(id);
		const table = season.tables[id] ?? [];
		byTier.set(tier, [...(byTier.get(tier) ?? []), ...table]);
		table.forEach((clubId, i) => {
			places.set(clubId, { tier, position: i + 1 });
			tiers.set(clubId, tier);
		});
	}
	const clubsByTier = copaClubsOf(byTier, places, keys);
	const kickoffAt = new Date(START);
	const roundOf = (
		round: number,
		previous: Parameters<typeof cupRoundMatches>[0]["previous"],
	) =>
		cupRoundMatches({
			gameId: 7,
			seasonNo: 1,
			cup: COPA_DEL_REY_ID,
			round,
			clubsByTier,
			previous,
			kickoffAt,
		});
	const homeWins = (matches: ReturnType<typeof roundOf>) =>
		matches.map((m) => ({ ...m, homeGoals: 1, awayGoals: 0 }));

	it("leaves out the reserve teams and starts each tier with the best places", () => {
		expect(reserves.size).toBeGreaterThan(20);
		const all = [...clubsByTier.values()].flat();
		expect(all).toHaveLength(
			[...byTier.values()].flat().length - reserves.size,
		);
		expect(all.some((c) => reserves.has(c))).toBe(false);
		expect(clubsByTier.get(1)).toEqual(season.tables[140]);
		// The winners of the five groups first, by id.
		const winners = [875, 876, 877, 878, 879].map((id) => season.at(id, 1));
		expect(clubsByTier.get(4)?.slice(0, 5)).toEqual(
			winners.sort((a, b) => a - b),
		);
	});

	it("throws for a club without a place in the season before", () => {
		expect(() => copaClubsOf(byTier, new Map(), keys)).toThrow(/no place/);
	});

	it("nine rounds without a reserve team; the second leg swaps the sides even after draws", () => {
		let previous: Parameters<typeof cupRoundMatches>[0]["previous"] = [];
		const sizes: number[] = [];
		for (let round = 1; round <= 7; round++) {
			const matches = roundOf(round, previous);
			sizes.push(matches.length);
			for (const m of matches) {
				expect(reserves.has(m.home) || reserves.has(m.away)).toBe(false);
				if (round > 6) continue;
				expect(tiers.get(m.home)).toBeGreaterThanOrEqual(
					tiers.get(m.away) ?? 9,
				);
			}
			previous = homeWins(matches);
		}
		expect(sizes).toEqual([10, 56, 28, 16, 8, 4, 2]);
		const level = previous.map((m) => ({ ...m, homeGoals: 1, awayGoals: 1 }));
		const second = roundOf(8, level);
		expect(second.map((m) => [m.home, m.away])).toEqual(
			previous.map((m) => [m.away, m.home]),
		);
		// Both second legs lost 0:1 after a 3:0 of the first one: the clubs at home go through.
		const final = roundOf(
			9,
			second.map((m) => ({
				...m,
				homeGoals: 0,
				awayGoals: 1,
				firstLeg: { home: 3, away: 0 },
			})),
		);
		expect(final).toHaveLength(1);
		expect([final[0]?.home, final[0]?.away].sort()).toEqual(
			second.map((m) => m.home).sort(),
		);
		expect(final[0]?.sourceKey).toMatch(/^game:7:1:143:cup:9:\d+$/);
	});

	it("the first round is due in the write reaching position 6, only with Spanish leagues", () => {
		expect(cupFirstRoundsDue(5, 6)).toEqual([COPA_DEL_REY_ID]);
		expect(cupFirstRoundsDue(6, 7)).toEqual([COPA_DEL_REY_ID]);
		expect(cupFirstRoundsDue(7, 8)).toEqual([]);
		expect(cupFirstRoundsDue(5, 6, CALENDAR, ["England"])).toEqual([]);
		expect(cupFirstRoundsDue(1, 2, CALENDAR, ["England"])).toEqual([
			LEAGUE_CUP_ID,
		]);
	});

	it("from season 2 on the order comes from the tables of the finished season before", async () => {
		const queries: { sql: string; params: unknown[] }[] = [];
		const tx = {
			execute: async (q: SQL) => {
				queries.push(new PgDialect().sqlToQuery(q));
				return [];
			},
		} as unknown as Parameters<typeof loadCopaClubs>[0];
		await loadCopaClubs(tx, 77, 5, new Map());
		const results = queries.filter((q) => q.sql.includes("dugout_game_result"));
		expect(results).toHaveLength(1);
		expect(results[0]?.params).toEqual([77, 4]);
	});

	it("the cups played at a position: without a Copa the season does not have", async () => {
		const at = CALENDAR.positionOfCupRound(FA_CUP_ID, FA_CUP_ROUNDS);
		const fa = { cup: FA_CUP_ID, round: 9 };
		const played = (rows: { competition_season_id: number }[]) => {
			let reads = 0;
			const tx = {
				execute: async () => {
					reads++;
					return rows;
				},
			} as unknown as Parameters<typeof loadCupsPlayedAt>[0];
			return loadCupsPlayedAt(tx, 1, 1, at).then((cups) => ({ cups, reads }));
		};
		expect(await played([])).toEqual({ cups: [fa], reads: 1 });
		expect((await played([{ competition_season_id: 5 }])).cups).toEqual([
			fa,
			{ cup: COPA_DEL_REY_ID, round: 9 },
		]);
	});

	it("two finals at one position: each winner's coach gets the bonus of his cup", () => {
		const final = (cup: CupFinal["cup"], fixtureId: number, home: number) => ({
			cup,
			seasonNo: 1,
			fixtureId,
			home: { clubId: home, name: "Home" },
			away: { clubId: 99, name: "Away" },
			homeLeagueApiId: null,
			awayLeagueApiId: null,
			result: {
				homeGoals: 1,
				awayGoals: 0,
				extraTime: false,
				homePens: null,
				awayPens: null,
			},
		});
		const fa = final(FA_CUP_ID, 1, 10);
		const copa = final(COPA_DEL_REY_ID, 2, 20);
		const seats = [
			{ coachId: 1, clubId: 10, tier: 2 },
			{ coachId: 2, clubId: 20, tier: 1 },
		];
		const delta = (f: CupFinal) =>
			seasonCupDelta(f, [fa, copa], seats, new Set([f.fixtureId]));
		expect(delta(fa)).toMatchObject({
			coachId: 1,
			cupDelta: cupBonus(2, FA_CUP_ID),
		});
		expect(delta(copa)).toMatchObject({ coachId: 2, cupDelta: 1400 });
	});
});

describe("firstLegsOf (copa-del-rey p2)", () => {
	const legs = (
		rows: [
			cup: CupId,
			seasonNo: number,
			round: number,
			home: number,
			away: number,
		][],
	) =>
		firstLegsOf(rows, ([cup, seasonNo, round, home, away]) => ({
			cup,
			seasonNo,
			round,
			home,
			away,
		}));

	it("pairs every second leg with the swapped match of the round before in its season", () => {
		const rows: Parameters<typeof legs>[0] = [
			[COPA_DEL_REY_ID, 1, 7, 1, 2],
			[COPA_DEL_REY_ID, 1, 7, 3, 4],
			[COPA_DEL_REY_ID, 1, 8, 4, 3],
			[COPA_DEL_REY_ID, 1, 8, 2, 1],
			[COPA_DEL_REY_ID, 2, 7, 1, 2],
			[COPA_DEL_REY_ID, 2, 8, 2, 1],
			// Rounds 7 and 8 of the FA Cup are single matches.
			[FA_CUP_ID, 1, 7, 2, 1],
			[FA_CUP_ID, 1, 8, 1, 2],
		];
		expect([...legs(rows)]).toEqual([
			[rows[2], rows[1]],
			[rows[3], rows[0]],
			[rows[5], rows[4]],
		]);
	});

	it("throws for a second leg without its first one", () => {
		expect(() => legs([[COPA_DEL_REY_ID, 1, 8, 2, 1]])).toThrow(/no first leg/);
	});
});

describe("super cups (super-cups p1)", () => {
	const SHIELD = COMMUNITY_SHIELD_ID;
	const kickoffAt = new Date(START);
	const result = (home: number, away: number, homeGoals = 1) => ({
		home,
		away,
		homeGoals,
		awayGoals: 0,
	});
	const finalOf = (
		cup: CupId,
		home: number,
		away: number,
		played = true,
	): CupFinal => ({
		cup,
		seasonNo: 1,
		fixtureId: 1,
		home: { clubId: home, name: "Home" },
		away: { clubId: away, name: "Away" },
		homeLeagueApiId: null,
		awayLeagueApiId: null,
		result: played
			? {
					homeGoals: 0,
					awayGoals: 1,
					extraTime: false,
					homePens: null,
					awayPens: null,
				}
			: null,
	});

	it("the Shield kicks off 3 days before the first league match of England", () => {
		const england = cupCalendarFixtures(
			[...world(), ...league(1, 140, 900, 20, 38, "Spain")],
			SHIELD,
		);
		const first = Math.min(...england.map((f) => f.kickoffAt.getTime()));
		expect(cupKickoff(england, SHIELD, 1).getTime()).toBe(first - 3 * DAY);
		expect(() => cupKickoff([], SHIELD, 1)).toThrow();
	});

	it("round 1 has the given pairs, the final the winners in their order", () => {
		const input = {
			gameId: 7,
			seasonNo: 2,
			cup: SUPERCOPA_ID as CupId,
			clubsByTier: new Map<number, number[]>(),
			kickoffAt,
		};
		const pairs = [
			{ home: 1, away: 4 },
			{ home: 2, away: 3 },
		];
		expect(
			cupRoundMatches({ ...input, round: 1, previous: [], pairs }),
		).toMatchObject([
			{ ...pairs[0], round: 1, sourceKey: "game:7:2:556:cup:1:1" },
			{ ...pairs[1], round: 1 },
		]);
		expect(() => cupRoundMatches({ ...input, round: 1, previous: [] })).toThrow(
			/no pairs/,
		);
		expect(
			cupRoundMatches({
				...input,
				round: 2,
				previous: [{ ...result(1, 4, 0), awayGoals: 1 }, result(2, 3)],
			}),
		).toMatchObject([{ home: 4, away: 2, round: 2 }]);
	});

	it("season 1: the real pairs of 2024/25; none when a club is not in the league", () => {
		const clubs = new Map([
			["of:manchester-city-fc", 16],
			["of:manchester-united-fc", 3],
			["of:real-madrid-cf", 82],
			["of:rcd-mallorca", 81],
			["of:athletic-club", 67],
			["of:fc-barcelona", 78],
		]);
		expect(firstSeasonPairs(SHIELD, clubs)).toEqual([{ home: 16, away: 3 }]);
		expect(firstSeasonPairs(SUPERCOPA_ID, clubs)).toEqual([
			{ home: 82, away: 81 },
			{ home: 67, away: 78 },
		]);
		clubs.delete("of:rcd-mallorca");
		expect(firstSeasonPairs(SUPERCOPA_ID, clubs)).toBeNull();
		expect(firstSeasonPairs(FA_CUP_ID, clubs)).toBeNull();
	});

	it("later: the table and the cup final of the season before", () => {
		const table = [1, 2, 3, 4, 5];
		// The away club won.
		const fa = finishedFinalOf(finalOf(FA_CUP_ID, 9, 5));
		expect(fa).toEqual({ winner: 5, runnerUp: 9 });
		expect(superCupPairs(SHIELD, table, fa)).toEqual([{ home: 1, away: 5 }]);
		expect(superCupPairs(SUPERCOPA_ID, table, fa)).toEqual([
			{ home: 1, away: 9 },
			{ home: 2, away: 5 },
		]);
		expect(finishedFinalOf(undefined)).toBeNull();
		expect(finishedFinalOf(finalOf(FA_CUP_ID, 9, 5, false))).toBeNull();
		expect(() => superCupPairs(FA_CUP_ID, table, null)).toThrow(/no super cup/);
	});

	/** A transaction answering each query by the first matching text. */
	const fakeTx = (answers: [text: string, rows: unknown[]][]) => {
		const queries: { sql: string; params: unknown[] }[] = [];
		const tx = {
			execute: async (q: SQL) => {
				const query = new PgDialect().sqlToQuery(q);
				queries.push(query);
				return answers.find(([text]) => query.sql.includes(text))?.[1] ?? [];
			},
		} as unknown as Parameters<typeof loadSuperCupPairs>[0];
		return { tx, queries };
	};

	it("loads season 1 by the source keys of the league's clubs", async () => {
		const { tx } = fakeTx([
			[
				"select id, source_key",
				[
					{ id: 16, source_key: "of:manchester-city-fc" },
					{ id: 3, source_key: "of:manchester-united-fc" },
				],
			],
			["gc.season_no = 1", [{ competition_season_id: 39 }]],
		]);
		expect(await loadSuperCupPairs(tx, 7, 1, SHIELD)).toEqual([
			{ home: 16, away: 3 },
		]);
	});

	it("takes the tables of the season start and reads only the final", async () => {
		const { tx, queries } = fakeTx([]);
		expect(
			await loadSuperCupPairs(tx, 7, 3, SHIELD, { 39: [11, 12, 13] }),
		).toEqual([{ home: 11, away: 12 }]);
		expect(queries).toHaveLength(1);
		expect(queries[0]?.params).toEqual(
			expect.arrayContaining([7, 2, FA_CUP_ID]),
		);
	});

	it("the season starts at 0; with the hook off at 1 without a query", async () => {
		expect(seasonStartOf({})).toBe(0);
		expect(seasonStartOf({ superCups: true })).toBe(0);
		expect(seasonStartOf({ superCups: false })).toBe(1);
		const { tx, queries } = fakeTx([]);
		await createSeasonOpener(tx, 7, 1, seasonStartOf({ superCups: false }));
		expect(queries).toEqual([]);
	});

	it("the Supercopa is due in the write reaching 19, never past 20; the Shield never", () => {
		expect(cupFirstRoundsDue(18, 19)).toEqual([SUPERCOPA_ID]);
		expect(cupFirstRoundsDue(19, 20)).toEqual([SUPERCOPA_ID]);
		expect(cupFirstRoundsDue(20, 21)).toEqual([]);
		expect(cupFirstRoundsDue(18, 19, CALENDAR, ["England"])).toEqual([]);
		for (let p = 0; p < CALENDAR.SEASON_END_POSITION; p++) {
			expect(cupFirstRoundsDue(p, p + 1)).not.toContain(SHIELD);
		}
	});

	it("the bonus of a super cup adds to another trophy of the season", () => {
		const shield = { ...finalOf(SHIELD, 9, 1), fixtureId: 1 };
		const fa = { ...finalOf(FA_CUP_ID, 9, 1), fixtureId: 2 };
		const seats = [{ coachId: 5, clubId: 1, tier: 1 }];
		expect(
			seasonCupDelta(fa, [shield, fa], seats, new Set([1, 2]))?.cupDelta,
		).toBe(200 + 800);
	});
});
