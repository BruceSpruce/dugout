import { describe, expect, it } from "vitest";

import {
	type CareerCountry,
	findCareerLeague,
	GENERATED_SQUAD_OFFSET,
} from "~/engine/career-leagues";
import {
	CALENDAR,
	COPA_DEL_REY_ID,
	type CupId,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
} from "~/engine/world-calendar";
import { EUROPE_POOL } from "~/import/world/europe-pool";
import { SPANISH_GROUPS } from "~/import/world/spain";
import { seniorClubKeyOf } from "~/import/world/spain-clubs";
import { AppError } from "~/server/app-error";
import type { LeagueAggregate } from "./leagues";
import {
	buildWorld,
	careerStageOf,
	coachSeats,
	type GameCompetitionRow,
	isStartLeague,
	pickRandomClub,
	pickStartClub,
	pickWorldVersion,
	REPORT_LEAGUES,
	type SeedFixture,
	type SeedSeat,
	squadSourcesOf,
	startPlaces,
	startRanking,
	WORLD_LEAGUES,
	type WorldSquadEntry,
	worldSquads,
} from "./world";

/** The code and params of the AppError `f` throws (fails when it throws anything else). */
function thrown(f: () => unknown) {
	try {
		f();
	} catch (e) {
		if (e instanceof AppError) return { code: e.code, params: e.params };
		throw e;
	}
	throw new Error("expected an AppError");
}

const agg = (over: Partial<LeagueAggregate>): LeagueAggregate => ({
	competitionSeasonId: 1,
	leagueApiId: 42,
	name: "League Two",
	country: "England",
	season: 2024,
	clubCount: 24,
	clubsWithSquad: 24,
	squadSource: "api",
	ready: false,
	...over,
});

/** One playable version per world league, ids 101.. in WORLD_LEAGUES order. */
const fullWorld = () =>
	WORLD_LEAGUES.map((l, i) =>
		agg({
			competitionSeasonId: 101 + i,
			leagueApiId: l.leagueApiId,
			squadSource: l.tier === 5 ? "generated" : "api",
		}),
	);

describe("pickWorldVersion", () => {
	it("prefers the ready, playable api version over generated", () => {
		const v = pickWorldVersion([
			agg({ competitionSeasonId: 1, squadSource: "generated" }),
			agg({ competitionSeasonId: 2, ready: true }),
		]);
		expect(v?.competitionSeasonId).toBe(2);
	});

	it("takes generated when the api version is not ready", () => {
		const v = pickWorldVersion([
			agg({ competitionSeasonId: 1, squadSource: "generated" }),
			agg({ competitionSeasonId: 2 }),
		]);
		expect(v?.competitionSeasonId).toBe(1);
	});

	it("takes generated when the ready api version is not playable", () => {
		const v = pickWorldVersion([
			agg({ competitionSeasonId: 1, squadSource: "generated" }),
			agg({ competitionSeasonId: 2, ready: true, clubsWithSquad: 23 }),
		]);
		expect(v?.competitionSeasonId).toBe(1);
	});

	it("takes a lone api version that failed calibration (not ready) when it is playable", () => {
		expect(
			pickWorldVersion([agg({ competitionSeasonId: 7 })])?.competitionSeasonId,
		).toBe(7);
	});

	it("rejects a lone api version with a club under 11 players", () => {
		expect(pickWorldVersion([agg({ clubsWithSquad: 23 })])).toBeUndefined();
		expect(
			pickWorldVersion([agg({ clubCount: 0, clubsWithSquad: 0 })]),
		).toBeUndefined();
	});
});

describe("buildWorld", () => {
	it("returns the tiers and pool groups in world order, England first", () => {
		const world = buildWorld(fullWorld());
		expect(world.ok).toBe(true);
		if (!world.ok) return;
		expect(world.competitions.map((c) => [c.tier, c.leagueApiId])).toEqual([
			[1, 39],
			[2, 40],
			[3, 41],
			[4, 42],
			[5, 900001],
			[5, 900002],
			[1, 140],
			[2, 141],
			[3, 435],
			[3, 436],
			[4, 875],
			[4, 876],
			[4, 877],
			[4, 878],
			[4, 879],
			[5, 900011],
			[5, 900012],
			[5, 900013],
			[5, 900014],
			[5, 900015],
			[1, 135],
			[1, 78],
			[1, 61],
			[1, 88],
			[1, 94],
		]);
		expect(world.competitions.map((c) => c.competitionSeasonId)).toEqual(
			Array.from({ length: 25 }, (_, i) => 101 + i),
		);
	});

	it("names a missing European pool after the missing leagues", () => {
		const world = buildWorld(fullWorld(), undefined, [900101]);
		expect(!world.ok && world.missing).toEqual([900101]);
		expect(!world.ok && world.error).toMatchObject({
			code: "worldNotLoaded",
			params: { leagues: "900101" },
		});
		const england = buildWorld(fullWorld().slice(1), undefined, [900101]);
		expect(!england.ok && england.missing).toEqual([39, 900101]);
	});

	it("is missing the leagues of the other countries when they are not loaded", () => {
		const england = fullWorld().slice(0, 6);
		const world = buildWorld(england);
		expect(!world.ok && world.missing).toHaveLength(19);
		// The test hook narrows the world before the missing leagues are counted.
		const only = buildWorld(england, ["England"]);
		expect(only.ok && only.competitions.map((c) => c.leagueApiId)).toEqual([
			39, 40, 41, 42, 900001, 900002,
		]);
		const spoiled = buildWorld(england.slice(1), ["England"]);
		expect(!spoiled.ok && spoiled.missing).toEqual([39]);
	});

	it("leaves the balance reports with England", () => {
		expect(REPORT_LEAGUES.map((l) => l.leagueApiId)).toEqual([
			39, 40, 41, 42, 900001, 900002,
		]);
	});

	it("picks the version per league (ready api over generated)", () => {
		const world = buildWorld([
			...fullWorld(),
			agg({ competitionSeasonId: 200, leagueApiId: 40, ready: true }),
			agg({
				competitionSeasonId: 201,
				leagueApiId: 40,
				squadSource: "generated",
			}),
		]);
		expect(world.ok && world.competitions[1]?.competitionSeasonId).toBe(200);
	});

	it("ignores other seasons and leagues outside the world", () => {
		const world = buildWorld([
			...fullWorld().filter((a) => a.leagueApiId !== 41),
			agg({ competitionSeasonId: 300, leagueApiId: 41, season: 2023 }),
			agg({ competitionSeasonId: 301, leagueApiId: 79 }),
		]);
		expect(world.ok).toBe(false);
		if (world.ok) return;
		expect(world.missing).toEqual([41]);
	});

	it("is worldNotLoaded with the list of missing leagues", () => {
		const world = buildWorld(
			fullWorld().filter(
				(a) => a.leagueApiId !== 41 && a.leagueApiId !== 900002,
			),
		);
		expect(world).toEqual({
			ok: false,
			missing: [41, 900002],
			error: { code: "worldNotLoaded", params: { leagues: "41,900002" } },
		});
	});

	it("counts an unplayable league as missing", () => {
		const world = buildWorld(
			fullWorld().map((a) =>
				a.leagueApiId === 42 ? { ...a, clubsWithSquad: 10 } : a,
			),
		);
		expect(!world.ok && world.missing).toEqual([42]);
	});
});

describe("coachSeats", () => {
	// 92 league clubs (20 + 3 x 24) and 48 pool clubs.
	const clubIds = Array.from({ length: 140 }, (_, i) => i + 1);
	const coaches = clubIds.map((clubId) => ({
		clubId,
		name: `Coach ${clubId}`,
		formation: clubId % 2 === 0 ? "4-3-3" : "4-4-2",
		nationality: clubId % 2 === 0 ? "Spain" : "England",
		birthDate: `19${50 + (clubId % 40)}-03-05`,
	}));
	const human = {
		name: "Mirek",
		nationality: "Poland",
		birthDate: "1985-01-01",
	};

	it("gives every club of the world one seat with exactly one human", () => {
		const seats = coachSeats(clubIds, coaches, 100, human);
		expect(seats).toHaveLength(140);
		expect(new Set(seats.map((s) => s.clubId)).size).toBe(140);
		const humans = seats.filter((s) => s.isHuman);
		expect(humans).toEqual([
			{ clubId: 100, isHuman: true, ...human, formation: "4-3-3" },
		]);
	});

	it("AI seats carry the global coach's name and formation", () => {
		const seats = coachSeats(clubIds, coaches, 100, human);
		expect(seats[0]).toEqual({
			clubId: 1,
			isHuman: false,
			name: "Coach 1",
			nationality: "England",
			birthDate: "1951-03-05",
			formation: "4-4-2",
		});
		expect(seats.filter((s) => !s.isHuman)).toHaveLength(139);
	});

	it("skips duplicate clubs and falls back to the default formation", () => {
		const you = {
			name: "You",
			nationality: "England",
			birthDate: "1990-01-01",
		};
		const seats = coachSeats([5, 6, 5], [], 6, you);
		expect(seats).toEqual([
			{
				clubId: 5,
				isHuman: false,
				name: "",
				nationality: null,
				birthDate: null,
				formation: "4-4-2",
			},
			{ clubId: 6, isHuman: true, ...you, formation: "4-4-2" },
		]);
	});

	it("throws when the human's club is not in the world", () => {
		expect(() => coachSeats([1, 2], coaches, 999, human)).toThrow();
	});
});

describe("pickRandomClub", () => {
	const clubs = Array.from({ length: 24 }, (_, i) => 1000 + i);

	it("maps the rng range onto the list", () => {
		expect(pickRandomClub(clubs, () => 0)).toBe(1000);
		expect(pickRandomClub(clubs, () => 0.999999)).toBe(1023);
		expect(pickRandomClub(clubs, () => 0.5)).toBe(1012);
	});

	it("is uniform over the League Two clubs", () => {
		// Deterministic LCG; 24 000 draws, every club within ±15% of 1000.
		let x = 12345;
		const rng = () => {
			x = (x * 1103515245 + 12345) % 2 ** 31;
			return x / 2 ** 31;
		};
		const counts = new Map<number, number>();
		for (let i = 0; i < 24_000; i++) {
			const c = pickRandomClub(clubs, rng);
			counts.set(c, (counts.get(c) ?? 0) + 1);
		}
		expect(counts.size).toBe(24);
		for (const n of counts.values()) {
			expect(n).toBeGreaterThan(850);
			expect(n).toBeLessThan(1150);
		}
	});

	it("throws on an empty list", () => {
		expect(() => pickRandomClub([], () => 0)).toThrow();
	});
});

describe("pickStartClub", () => {
	/** Deterministic LCG in [0, 1). */
	const lcg = (seed: number) => {
		let x = seed;
		return () => {
			x = (x * 1103515245 + 12345) % 2 ** 31;
			return x / 2 ** 31;
		};
	};
	const ids = (first: number, n: number) =>
		Array.from({ length: n }, (_, i) => ({ clubId: first + i }));
	const england = [
		{ country: "England" as const, tier: 1 as const, clubs: ids(1, 20) },
		{ country: "England" as const, tier: 4 as const, clubs: ids(101, 24) },
		{ country: "England" as const, tier: 5 as const, clubs: ids(201, 24) },
	];
	// Tiers 3-5 of Spain with their real source keys.
	const sourceKeys = new Map<number, string | null>();
	const spain = SPANISH_GROUPS.map((g, i) => {
		const clubs = ids(1000 * (i + 1), g.size);
		clubs.forEach((c, k) => {
			sourceKeys.set(c.clubId, `${g.key}:${k + 1}`);
		});
		return { country: "Spain" as const, tier: g.tier, clubs };
	});
	const world = [...england, ...spain];
	const lowest = spain.filter((c) => c.tier === 4).flatMap((c) => c.clubs);
	const isReserve = (clubId: number) =>
		seniorClubKeyOf(sourceKeys.get(clubId) ?? "") !== undefined;
	const pick = (over: Partial<Parameters<typeof pickStartClub>[0]> = {}) =>
		pickStartClub({ world, sourceKeys, rng: lcg(1), ...over });

	it("draws every first team of Spain's lowest league and no reserve team", () => {
		expect(lowest).toHaveLength(90);
		const firstTeams = lowest.filter((c) => !isReserve(c.clubId));
		expect(firstTeams).toHaveLength(73);
		const rng = lcg(7);
		const drawn = new Set<number>();
		for (let i = 0; i < 5000; i++) {
			const p = pick({ country: "Spain", rng });
			expect(p?.swapCandidates).toBe(4);
			if (p) drawn.add(p.clubId);
		}
		expect([...drawn].sort((a, b) => a - b)).toEqual(
			firstTeams.map((c) => c.clubId),
		);
	});

	it("a random country: each with the same chance, 5 candidates", () => {
		const rng = lcg(12345);
		const drawn: Partial<Record<CareerCountry, number>> = {};
		for (let i = 0; i < 10_000; i++) {
			const p = pick({ rng });
			expect(p?.swapCandidates).toBe(5);
			const clubId = p?.clubId ?? 0;
			const home = world.find((c) => c.clubs.some((k) => k.clubId === clubId));
			expect(home?.tier).toBe(4);
			expect(isReserve(clubId)).toBe(false);
			if (home) drawn[home.country] = (drawn[home.country] ?? 0) + 1;
		}
		expect(drawn.England).toBeGreaterThan(4700);
		expect(drawn.Spain).toBeGreaterThan(4700);
	});

	it("takes no number for the country when it is chosen or the only one", () => {
		const leagueTwo = ids(101, 24).map((c) => c.clubId);
		for (let seed = 1; seed <= 50; seed++) {
			const expected = pickRandomClub(leagueTwo, lcg(seed));
			expect(pick({ country: "England", rng: lcg(seed) })).toEqual({
				clubId: expected,
				swapCandidates: 4,
			});
			expect(pick({ world: england, rng: lcg(seed) })).toEqual({
				clubId: expected,
				swapCandidates: 5,
			});
		}
	});

	it("a chosen club of tiers 1-4 of either country, a reserve team too, has no swap", () => {
		const reserve = lowest.find((c) => isReserve(c.clubId))?.clubId ?? 0;
		for (const clubId of [1, 101, reserve]) {
			expect(pick({ clubId })).toEqual({ clubId, swapCandidates: null });
		}
	});

	it("never starts in a league of the background, and draws as without one", () => {
		const italy = {
			country: "Italy" as const,
			tier: 1 as const,
			clubs: ids(50_001, 20),
		};
		const wide = [...world, italy];
		expect(pick({ world: wide, clubId: 50_001 })).toBeNull();
		expect(pick({ world: wide, country: "Italy" })).toBeNull();
		for (let seed = 1; seed <= 50; seed++) {
			expect(pick({ world: wide, rng: lcg(seed) })).toEqual(
				pick({ rng: lcg(seed) }),
			);
		}
		expect(wide.filter(isStartLeague)).not.toContain(italy);
	});

	it("is null for a pool club, an unknown club and a country outside the world", () => {
		const pool = spain.find((c) => c.tier === 5)?.clubs[0]?.clubId;
		expect(pick({ clubId: 201 })).toBeNull();
		expect(pick({ clubId: pool })).toBeNull();
		expect(pick({ clubId: 999_999 })).toBeNull();
		expect(pick({ world: england, country: "Spain" })).toBeNull();
	});
});

describe("squadSourcesOf", () => {
	const row = (over: Partial<GameCompetitionRow>): GameCompetitionRow => ({
		seasonNo: 1,
		stage: "league",
		ownerGameId: null,
		competitionSeasonId: 1,
		leagueApiId: 39,
		squadSource: "generated",
		...over,
	});

	it("takes the imported leagues of season 1 with the tier of their league", () => {
		expect(
			squadSourcesOf([
				row({ competitionSeasonId: 6, leagueApiId: 900002 }),
				row({ competitionSeasonId: 5, leagueApiId: 900001 }),
				row({ competitionSeasonId: 2, leagueApiId: 40 }),
				row({ competitionSeasonId: 1 }),
			]),
		).toEqual([
			{ competitionSeasonId: 1, tier: 1, strengthOffset: 0 },
			{ competitionSeasonId: 2, tier: 2, strengthOffset: 0 },
			{ competitionSeasonId: 5, tier: 5, strengthOffset: 0 },
			{ competitionSeasonId: 6, tier: 5, strengthOffset: 0 },
		]);
	});

	it("takes the European pool as a top tier without a league, on the scale of the world", () => {
		const pool = (england: string) =>
			squadSourcesOf([
				row({ competitionSeasonId: 9, leagueApiId: 900101, stage: "pool" }),
				row({ squadSource: england }),
			]).find((s) => s.pool);
		expect(pool("generated")).toEqual({
			competitionSeasonId: 9,
			tier: 1,
			strengthOffset: EUROPE_POOL.strengthOffset,
			pool: true,
			background: "generated",
		});
		expect(pool("api")?.strengthOffset).toBe(
			EUROPE_POOL.strengthOffset + GENERATED_SQUAD_OFFSET,
		);
	});

	it("gives a background league its offset, more on generated squads next to a real league 39", () => {
		const offsets = (england: string, netherlands: string) =>
			squadSourcesOf([
				row({
					competitionSeasonId: 9,
					leagueApiId: 88,
					squadSource: netherlands,
				}),
				row({ competitionSeasonId: 5, leagueApiId: 140 }),
				row({ squadSource: england }),
				// Another version of league 39 that is not the squad source of this career.
				row({ competitionSeasonId: 3, seasonNo: 2, squadSource: "api" }),
			]).map((s) => s.strengthOffset);
		const own = findCareerLeague(88)?.strengthOffset ?? 0;
		expect(own).toBeGreaterThan(0);
		expect(offsets("generated", "generated")).toEqual([0, 0, own]);
		expect(offsets("generated", "api")).toEqual([0, 0, own]);
		expect(offsets("api", "api")).toEqual([0, 0, own]);
		expect(offsets("api", "generated")).toEqual([
			0,
			0,
			own + GENERATED_SQUAD_OFFSET,
		]);
	});

	it("names the squads of the background only", () => {
		expect(
			squadSourcesOf([
				row({ squadSource: "api" }),
				row({ competitionSeasonId: 5, leagueApiId: 140 }),
				row({ competitionSeasonId: 7, leagueApiId: 135, squadSource: "api" }),
				row({ competitionSeasonId: 8, leagueApiId: 94 }),
				row({ competitionSeasonId: 9, leagueApiId: 900101, stage: "pool" }),
			]).map((s) => s.background),
		).toEqual([undefined, undefined, "api", "generated", "generated"]);
	});

	it("throws for a league outside the career", () => {
		expect(() => squadSourcesOf([row({ leagueApiId: 79 })])).toThrow("79");
	});

	it("leaves out play-offs, later seasons and competitions of a game", () => {
		expect(
			squadSourcesOf([
				row({ competitionSeasonId: 2, leagueApiId: 40 }),
				row({
					competitionSeasonId: 100,
					leagueApiId: 40,
					stage: "playoff",
					ownerGameId: 7,
				}),
				row({
					competitionSeasonId: 101,
					leagueApiId: 40,
					seasonNo: 2,
					ownerGameId: 7,
				}),
				row({ competitionSeasonId: 3, leagueApiId: 41, seasonNo: 2 }),
				row({ competitionSeasonId: 102, leagueApiId: 42, ownerGameId: 7 }),
				row({ competitionSeasonId: 4, leagueApiId: 42, stage: "playoff" }),
			]),
		).toEqual([{ competitionSeasonId: 2, tier: 2, strengthOffset: 0 }]);
	});
});

describe("careerStageOf", () => {
	const CUPS = new Set<CupId>([LEAGUE_CUP_ID, FA_CUP_ID, COPA_DEL_REY_ID]);

	it("a shared cup position: the cup of the user's country, only a cup played this season", () => {
		const copa = { kind: "cup", cup: COPA_DEL_REY_ID, round: 2 };
		const fa = { kind: "cup", cup: FA_CUP_ID, round: 1 };
		const english = new Set<CupId>([LEAGUE_CUP_ID, FA_CUP_ID]);
		expect(careerStageOf(15, 42, "Spain", CUPS)).toEqual(copa);
		expect(careerStageOf(15, 46, "England", CUPS)).toEqual(fa);
		expect(careerStageOf(15, 42, "Spain", english)).toEqual(fa);
		// Only an English cup is played there.
		expect(careerStageOf(3, 42, "Spain", CUPS)).toEqual({
			kind: "cup",
			cup: LEAGUE_CUP_ID,
			round: 1,
		});
	});

	it("Spain: the last round at position 60, the play-offs from 62 (spain-promotion-relegation p2)", () => {
		expect(careerStageOf(60, 42, "Spain", CUPS)).toEqual({
			kind: "round",
			round: 42,
		});
		expect(careerStageOf(62, 42, "Spain", CUPS)).toEqual({ kind: "playoffs" });
		expect(careerStageOf(62, 46, "England", CUPS)).toEqual({
			kind: "round",
			round: 46,
		});
	});

	it("maps a league step onto the league's round, then play-offs and season end", () => {
		// A 38-round league pauses in step 1, so step 3 is its round 2.
		expect(
			careerStageOf(CALENDAR.positionOfLeagueStep(3), 38, "England", CUPS),
		).toEqual({
			kind: "round",
			round: 2,
		});
		expect(
			careerStageOf(CALENDAR.positionOfLeagueStep(46), 46, "England", CUPS),
		).toEqual({
			kind: "round",
			round: 46,
		});
		// Position 47 is league step 35 (six League Cup and six FA Cup rounds before it).
		expect(careerStageOf(47, 46, "England", CUPS)).toEqual({
			kind: "round",
			round: 35,
		});
		expect(careerStageOf(5, null, "England", CUPS)).toEqual({
			kind: "round",
			round: 4,
		});
		// A cup position: the cup round.
		expect(
			careerStageOf(
				CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 1),
				46,
				"England",
				CUPS,
			),
		).toEqual({
			kind: "cup",
			cup: LEAGUE_CUP_ID,
			round: 1,
		});
		expect(
			careerStageOf(
				CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, 7),
				38,
				"England",
				CUPS,
			),
		).toEqual({
			kind: "cup",
			cup: LEAGUE_CUP_ID,
			round: 7,
		});
		for (const step of Object.values(CALENDAR.PLAYOFF_POSITIONS)) {
			expect(careerStageOf(step, 46, "England", CUPS)).toEqual({
				kind: "playoffs",
			});
		}
		expect(
			careerStageOf(CALENDAR.SEASON_END_POSITION, 46, "England", CUPS),
		).toEqual({
			kind: "seasonEnd",
		});
	});
});

describe("worldSquads", () => {
	const entry = (over: Partial<WorldSquadEntry>): WorldSquadEntry => ({
		playerId: 1,
		clubId: 10,
		tier: 1,
		minutes: 0,
		rating: null,
		...over,
	});
	/** Eleven fillers per club so the size check passes (ids from 1000 + 100 x club). */
	const fillers = (...clubIds: number[]) =>
		clubIds.flatMap((clubId) =>
			Array.from({ length: 11 }, (_, i) =>
				entry({ playerId: 1000 + 100 * clubId + i, clubId, minutes: 900 }),
			),
		);

	it("najwiecej minut wygrywa, zawodnik znika z drugiej kadry", () => {
		const clubOf = worldSquads([
			...fillers(10, 20),
			entry({ playerId: 1, clubId: 10, tier: 1, minutes: 300, rating: 8 }),
			entry({ playerId: 1, clubId: 20, tier: 2, minutes: 1200, rating: 6 }),
		]);
		expect(clubOf.get(1)).toBe(20);
		expect([...clubOf.values()].filter((c) => c === 10)).toHaveLength(11);
		expect([...clubOf.values()].filter((c) => c === 20)).toHaveLength(12);
	});

	it("remis minut: wyzszy rating, null najnizej", () => {
		const clubOf = worldSquads([
			...fillers(10, 20, 30),
			entry({ playerId: 1, clubId: 10, tier: 1, minutes: 500, rating: 6.8 }),
			entry({ playerId: 1, clubId: 20, tier: 2, minutes: 500, rating: 7.1 }),
			entry({ playerId: 2, clubId: 10, tier: 1, minutes: 0, rating: null }),
			entry({ playerId: 2, clubId: 30, tier: 3, minutes: 0, rating: 6 }),
		]);
		expect(clubOf.get(1)).toBe(20);
		expect(clubOf.get(2)).toBe(30);
	});

	it("remis minut i ratingu: wyzszy poziom (nizszy tier)", () => {
		const clubOf = worldSquads([
			...fillers(10, 20),
			entry({ playerId: 1, clubId: 20, tier: 3, minutes: 0, rating: null }),
			entry({ playerId: 1, clubId: 10, tier: 2, minutes: 0, rating: null }),
		]);
		expect(clubOf.get(1)).toBe(10);
	});

	it("klub z mniej niz 11 zawodnikami po deduplikacji: blad z nazwa klubu", () => {
		const entries = [
			...fillers(20),
			...Array.from({ length: 11 }, (_, i) =>
				entry({ playerId: 1 + i, clubId: 10, tier: 2, minutes: 100 }),
			),
			entry({ playerId: 1, clubId: 20, tier: 1, minutes: 2000 }),
		];
		expect(
			thrown(() =>
				worldSquads(entries, [
					{ clubId: 10, name: "Grimsby Town" },
					{ clubId: 20, name: "Arsenal" },
				]),
			),
		).toEqual({
			code: "worldSquadTooSmall",
			params: { club: "Grimsby Town", players: 10, min: 11 },
		});
		// A club of the list with no squad rows at all is also an error.
		expect(
			thrown(() =>
				worldSquads(fillers(20), [
					{ clubId: 20, name: "Arsenal" },
					{ clubId: 30, name: "Empty FC" },
				]),
			),
		).toEqual({
			code: "worldSquadTooSmall",
			params: { club: "Empty FC", players: 0, min: 11 },
		});
	});
});

describe("startRanking", () => {
	const seat = (clubId: number, over: Partial<SeedSeat> = {}): SeedSeat => ({
		coachId: 100 + clubId,
		clubId,
		isHuman: false,
		clubName: `Klub ${clubId}`,
		sourceKey: null,
		...over,
	});
	const f = (
		competitionSeasonId: number,
		tier: number,
		homeClubId: number,
		awayClubId: number,
		homeGoals: number | null = null,
		awayGoals: number | null = null,
		leagueApiId = tier === 5 ? 900001 : 38 + tier,
	): SeedFixture & { leagueApiId: number } => ({
		competitionSeasonId,
		leagueApiId,
		tier,
		homeClubId,
		awayClubId,
		homeGoals,
		awayGoals,
	});
	const by = (rows: ReturnType<typeof startRanking>) =>
		new Map(rows.map((r) => [r.coachId, r]));

	it("liga: punkty wedlug tabeli zagranych meczow; klub bez meczu ostatni", () => {
		// Table: club 2, club 3, club 1; club 4 has no played fixture.
		const out = by(
			startRanking(
				[1, 2, 3, 4].map((c) => seat(c)),
				[f(1, 1, 2, 1, 3, 0), f(1, 1, 3, 1, 1, 0), f(1, 1, 4, 2)],
			),
		);
		expect(out.get(102)).toEqual({ coachId: 102, points: 4000, rank: 1 });
		expect(out.get(103)).toEqual({ coachId: 103, points: 3000, rank: 2 });
		expect(out.get(101)).toEqual({ coachId: 101, points: 2000, rank: 3 });
		expect(out.get(104)).toEqual({ coachId: 104, points: 1000, rank: 4 });
	});

	it("pula: miejsce = numer klubu z sourceKey; bez klucza ostatni", () => {
		const out = by(
			startRanking(
				[
					seat(1, { sourceKey: "pool:A:2" }),
					seat(2, { sourceKey: "pool:A:1" }),
					seat(3),
				],
				// A played fixture does not matter in the pool.
				[f(5, 5, 1, 2, 4, 0), f(5, 5, 3, 1)],
			),
		);
		expect(out.get(102)?.points).toBeCloseTo(4, 12);
		expect(out.get(101)?.points).toBeCloseTo((4 * 2) / 3, 12);
		expect(out.get(103)?.points).toBeCloseTo(4 / 3, 12);
		expect([102, 101, 103].map((c) => out.get(c)?.rank)).toEqual([1, 2, 3]);
	});

	it("liga bez wynikow: miejsce = numer klubu z sourceKey grupy es:", () => {
		const seats = [
			seat(1, { sourceKey: "es:435:3" }),
			seat(2, { sourceKey: "es:435:1" }),
			seat(3, { sourceKey: "es:435:2" }),
		];
		const fixtures = [f(7, 3, 1, 2), f(7, 3, 3, 1)];
		const places = startPlaces(seats, fixtures);
		expect([1, 2, 3].map((c) => places.get(c)?.position)).toEqual([3, 1, 2]);
		// With results the table decides.
		const played = startPlaces(seats, [f(7, 3, 1, 2, 2, 0), f(7, 3, 3, 1)]);
		expect([1, 2, 3].map((c) => played.get(c)?.position)).toEqual([1, 2, 3]);
	});

	it("gracz startuje z 0 i jest za trenerami AI; rangi 1..N", () => {
		const out = startRanking(
			[
				seat(1, { isHuman: true }),
				seat(2),
				seat(3, { sourceKey: "pool:A:1" }),
				seat(4, { sourceKey: "pool:A:2" }),
			],
			[f(1, 4, 1, 2, 5, 0), f(5, 5, 3, 4)],
		);
		expect(by(out).get(101)).toEqual({ coachId: 101, points: 0, rank: 4 });
		expect(out.map((r) => r.rank).sort()).toEqual([1, 2, 3, 4]);
	});

	it("a background league: its coaches get their points and no rank, the market 1..N", () => {
		const market = [
			seat(1, { isHuman: true }),
			seat(2),
			seat(5, { sourceKey: "pool:A:1" }),
		];
		const leagues = [f(1, 1, 2, 1, 2, 0), f(5, 5, 5, 6)];
		const out = by(
			startRanking(
				[...market, seat(3), seat(4)],
				[...leagues, f(9, 1, 3, 4, 1, 0, 135)],
			),
		);
		expect(out.get(103)).toEqual({ coachId: 103, points: 4000, rank: null });
		expect(out.get(104)).toEqual({ coachId: 104, points: 2000, rank: null });
		const alone = startRanking(market, leagues);
		expect(alone.map((r) => r.rank)).toEqual([3, 1, 2]);
		for (const row of alone) expect(out.get(row.coachId)).toEqual(row);
	});
});
