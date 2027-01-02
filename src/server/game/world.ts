// Career world builder (pure): which version of each world league a new career plays, the coaching
// seats of every club of the world, the club the human starts at, the club each player starts at and the
// start ranking of the coaches. The DB layer is in load-career.ts, coach-ranking.ts and the game
// router.

import {
	CAREER_LEAGUES,
	type CareerCountry,
	careerLeagueOf,
	careerStrengthOffset,
	isMarketCountry,
	type MarketCountry,
} from "~/engine/career-leagues";
import { leagueTable } from "~/engine/club-strength";
import { rankMarketCoaches, seedPoints } from "~/engine/coach-points";
import { shownCupAt } from "~/engine/cups";
import { START_SWAP_CANDIDATES } from "~/engine/start-swap";
import { DEFAULT_TACTIC } from "~/engine/tactics";
import type { Tier } from "~/engine/tier-strength";
import {
	CALENDAR,
	type CupId,
	lastLeagueStepOf,
	roundAtStep,
} from "~/engine/world-calendar";
import { POOL_SEASON } from "~/import/world/england";
import { EUROPE_POOL } from "~/import/world/europe-pool";
import { seniorClubKeyOf } from "~/import/world/spain-clubs";
import { AppError, type AppErrorData, appError } from "~/server/app-error";
import { isPlayable, type LeagueAggregate, MIN_SQUAD_SIZE } from "./leagues";

/** Tier of the clubs a career at a random club starts at, in every country: the lowest league. */
export const START_TIER = 4;

/**
 * The first country of the world, which every career has; a career can start in any of
 * MARKET_COUNTRIES. The default where no country is known: the balance reports and an unemployed human without a last club.
 */
export const START_COUNTRY: CareerCountry = "England";

/** Tier of the non-league pool groups. */
export const POOL_TIER = 5;

/**
 * Whether a career can start at the clubs of a league: tiers 1-4 of the market countries, never the
 * pool or a league played in the background only.
 */
export const isStartLeague = <T extends { country: CareerCountry; tier: Tier }>(
	league: T,
): league is T & { country: MarketCountry } =>
	league.tier < POOL_TIER && isMarketCountry(league.country);

/** Every competition of the career world, by country: tiers 1-4, then the pool groups (tier 5). */
export const WORLD_LEAGUES: {
	country: CareerCountry;
	tier: Tier;
	leagueApiId: number;
}[] = [...CAREER_LEAGUES];

/**
 * Version a career plays for one league (all versions of one league and season): the ready,
 * playable api version, else a playable generated one, else the lone playable api version
 * (calibration FAIL allowed). Extends `offeredVersion` of the free-mode league list.
 */
export function pickWorldVersion(
	versions: LeagueAggregate[],
): LeagueAggregate | undefined {
	const playable = versions.filter(isPlayable);
	return (
		playable.find((v) => v.squadSource === "api" && v.ready) ??
		playable.find((v) => v.squadSource === "generated") ??
		playable.find((v) => v.squadSource === "api")
	);
}

/**
 * The leagues of START_COUNTRY: the world of the balance reports that measure England only
 * (world-input.ts without countries, calibration:report --promotion).
 */
export const REPORT_LEAGUES = WORLD_LEAGUES.filter(
	(l) => l.country === START_COUNTRY,
);

export type WorldCompetition = {
	country: CareerCountry;
	tier: Tier;
	leagueApiId: number;
	competitionSeasonId: number;
};

export type WorldResult =
	| { ok: true; competitions: WorldCompetition[] }
	| { ok: false; error: AppErrorData; missing: number[] };

/**
 * The world of a new career from the loaded competition seasons: one version per world league
 * of the world season (WORLD_LEAGUES order). `worldNotLoaded` with the leagueApiIds of the
 * leagues that have no playable version (param `leagues`, comma separated). `countries` (default
 * all) narrows the world before the missing leagues are counted. `otherMissing` = competitions of
 * the world outside the registry that are not loaded (the European pool), named after the leagues.
 */
export function buildWorld(
	available: LeagueAggregate[],
	countries?: readonly CareerCountry[],
	otherMissing: readonly number[] = [],
): WorldResult {
	const competitions: WorldCompetition[] = [];
	const missing: number[] = [];
	for (const league of WORLD_LEAGUES) {
		if (countries && !countries.includes(league.country)) continue;
		const picked = pickWorldVersion(
			available.filter(
				(a) => a.leagueApiId === league.leagueApiId && a.season === POOL_SEASON,
			),
		);
		if (picked) {
			competitions.push({
				country: league.country,
				tier: league.tier,
				leagueApiId: league.leagueApiId,
				competitionSeasonId: picked.competitionSeasonId,
			});
		} else {
			missing.push(league.leagueApiId);
		}
	}
	missing.push(...otherMissing);
	if (missing.length > 0) {
		return {
			ok: false,
			missing,
			error: appError("worldNotLoaded", { leagues: missing.join(",") }),
		};
	}
	return { ok: true, competitions };
}

export type CoachSeat = {
	clubId: number;
	isHuman: boolean;
	name: string;
	nationality: string | null;
	birthDate: string | null;
	formation: string;
};

/**
 * The coaches of a new career, one per club of the world (duplicates ignored, input order kept),
 * each at his club from the start (createCareer opens their spells): AI seats take
 * the name, nationality, birth date and formation of the club's global coach (no coach =
 * DEFAULT_TACTIC formation, empty name, null profile); the human's club gets the human seat with
 * the `human` profile and its former AI coach's
 * formation as the starting one. Throws when the human's club is not in `clubIds`.
 */
export function coachSeats(
	clubIds: number[],
	coaches: {
		clubId: number;
		name: string;
		formation: string;
		nationality?: string | null;
		birthDate?: string | null;
	}[],
	humanClubId: number,
	human: { name: string; nationality: string; birthDate: string },
): CoachSeat[] {
	const coachOf = new Map(coaches.map((c) => [c.clubId, c]));
	const seats: CoachSeat[] = [];
	const seen = new Set<number>();
	for (const clubId of clubIds) {
		if (seen.has(clubId)) continue;
		seen.add(clubId);
		const coach = coachOf.get(clubId);
		const formation = coach?.formation ?? DEFAULT_TACTIC.formation;
		seats.push(
			clubId === humanClubId
				? { clubId, isHuman: true, ...human, formation }
				: {
						clubId,
						isHuman: false,
						name: coach?.name ?? "",
						nationality: coach?.nationality ?? null,
						birthDate: coach?.birthDate ?? null,
						formation,
					},
		);
	}
	if (!seen.has(humanClubId)) {
		throw new Error(`coachSeats: club ${humanClubId} is not in the world`);
	}
	return seats;
}

/** A uniformly random club id (rng in [0, 1)); throws on an empty list. */
export function pickRandomClub(clubIds: number[], rng: () => number): number {
	if (clubIds.length === 0) throw new Error("pickRandomClub: no clubs");
	const i = Math.min(clubIds.length - 1, Math.floor(rng() * clubIds.length));
	return clubIds[i] as number;
}

/**
 * The club the human starts at and the number of candidates in his start swap (null = no swap);
 * null when the world has no such club. A chosen club: any of a start league (isStartLeague), reserve
 * teams too, without a swap. Without one a random club of tier START_TIER that is no reserve team, of
 * `country` or of a random market country (each with the same chance, then each of its clubs). The country
 * takes a number of `rng` only when there is one to draw. `sourceKeys` (club.source_key by club id)
 * is read only for the clubs of START_TIER.
 */
export function pickStartClub(input: {
	world: readonly {
		country: CareerCountry;
		tier: Tier;
		clubs: readonly { clubId: number }[];
	}[];
	sourceKeys: ReadonlyMap<number, string | null>;
	clubId?: number;
	country?: CareerCountry;
	rng: () => number;
}): { clubId: number; swapCandidates: number | null } | null {
	const { sourceKeys, clubId, rng } = input;
	const world = input.world.filter(isStartLeague);
	if (clubId !== undefined) {
		const found = world.some((c) => c.clubs.some((k) => k.clubId === clubId));
		return found ? { clubId, swapCandidates: null } : null;
	}
	const countries = [...new Set(world.map((c) => c.country))];
	const country =
		input.country ??
		(countries.length > 1
			? countries[
					Math.min(countries.length - 1, Math.floor(rng() * countries.length))
				]
			: countries[0]);
	if (country === undefined || !countries.some((c) => c === country))
		return null;
	const clubIds = world
		.filter((c) => c.country === country && c.tier === START_TIER)
		.flatMap((c) => c.clubs.map((k) => k.clubId))
		.filter((id) => seniorClubKeyOf(sourceKeys.get(id) ?? "") === undefined);
	return {
		clubId: pickRandomClub(clubIds, rng),
		swapCandidates:
			input.country === undefined
				? START_SWAP_CANDIDATES.randomCountry
				: START_SWAP_CANDIDATES.chosenCountry,
	};
}

/** Its squad source says whether a career plays on real squads (careerStrengthOffset). */
const PREMIER_LEAGUE_ID = 39;

/** A competition of a game's world joined with its competition_season. */
export type GameCompetitionRow = {
	seasonNo: number;
	/** game_competition.stage: "league", "playoff", "cup" or "pool". */
	stage: string;
	/** competition_season.game_id: null = an imported (global) competition. */
	ownerGameId: number | null;
	competitionSeasonId: number;
	leagueApiId: number;
	/** competition_season.squad_source. */
	squadSource: string;
};

/** A competition the squads of a career come from, with the tier of its strength offset. */
export type SquadSourceCompetition = {
	competitionSeasonId: number;
	tier: Tier;
	/** On top of the offset of the tier (careerStrengthOffset). */
	strengthOffset: number;
	/** The European pool: no fixtures, its clubs are those of its squads. Absent for a league. */
	pool?: true;
	/** Its squad_source when its clubs take no part in the market (isMarketCountry); else absent. */
	background?: string;
};

/**
 * Where every season of a career takes its squads, stats and attributes from (no transfers): the
 * imported league competitions and the European pool of the game's season 1 (play-offs and
 * competitions of a game have no squads). `tier` is the career tier of that competition's league, whatever league the clubs
 * play in later. By tier, then competition season id.
 */
export function squadSourcesOf(
	worldRows: GameCompetitionRow[],
): SquadSourceCompetition[] {
	const sources = worldRows.filter(
		(r) =>
			r.seasonNo === 1 &&
			(r.stage === "league" || r.stage === "pool") &&
			r.ownerGameId === null,
	);
	const englandSource = sources.find(
		(r) => r.leagueApiId === PREMIER_LEAGUE_ID,
	)?.squadSource;
	return sources
		.map((r): SquadSourceCompetition => {
			if (r.stage === "pool") {
				return {
					competitionSeasonId: r.competitionSeasonId,
					tier: EUROPE_POOL.tier,
					strengthOffset: careerStrengthOffset({
						strengthOffset: EUROPE_POOL.strengthOffset,
						market: false,
						squadSource: r.squadSource,
						englandSource,
					}),
					pool: true,
					background: r.squadSource,
				};
			}
			const { tier, country, strengthOffset } = careerLeagueOf(r.leagueApiId);
			return {
				competitionSeasonId: r.competitionSeasonId,
				tier,
				strengthOffset: careerStrengthOffset({
					strengthOffset,
					market: isMarketCountry(country),
					squadSource: r.squadSource,
					englandSource,
				}),
				...(isMarketCountry(country) ? {} : { background: r.squadSource }),
			};
		})
		.sort(
			(a, b) =>
				a.tier - b.tier || a.competitionSeasonId - b.competitionSeasonId,
		);
}

/** Where a game position stands, as the saved-games list describes it. */
export type CareerStage =
	| { kind: "round"; round: number }
	| { kind: "cup"; cup: CupId; round: number }
	| { kind: "playoffs" }
	| { kind: "seasonEnd" };

/**
 * The stage of a game at world position `step`: the round of the user's league (`totalRounds`;
 * null = unknown, the step itself; `country` = the country of that league), a cup round (shownCupAt:
 * the cup of his country, else another one; `cups` = those with matches in the season), the play-offs
 * after the last league step, or the finished season.
 */
export function careerStageOf(
	step: number,
	totalRounds: number | null,
	country: string,
	cups: ReadonlySet<CupId>,
): CareerStage {
	if (step >= CALENDAR.SEASON_END_POSITION) return { kind: "seasonEnd" };
	if (CALENDAR.playoffRoundOf(step, country) !== null)
		return { kind: "playoffs" };
	const cup = shownCupAt(step, country, cups);
	if (cup !== null) return { kind: "cup", cup: cup.cup, round: cup.round };
	const lastStep = lastLeagueStepOf(country);
	const leagueStep = Math.min(CALENDAR.upcomingLeagueStep(step), lastStep);
	return {
		kind: "round",
		round:
			totalRounds && totalRounds <= lastStep
				? roundAtStep(leagueStep, totalRounds, country)
				: leagueStep,
	};
}

/** A squad row of the world: a player in the squad of a club of a world competition. */
export type WorldSquadEntry = {
	playerId: number;
	clubId: number;
	tier: number;
	/** Minutes in the competition season of that squad (2024/25). */
	minutes: number;
	/** Minute-weighted rating there; null = none. */
	rating: number | null;
};

/** True when entry `a` keeps the player over `b`: more minutes, higher rating, higher tier, lower club id. */
const keeps = (a: WorldSquadEntry, b: WorldSquadEntry): boolean => {
	if (a.minutes !== b.minutes) return a.minutes > b.minutes;
	const ra = a.rating ?? Number.NEGATIVE_INFINITY;
	const rb = b.rating ?? Number.NEGATIVE_INFINITY;
	if (ra !== rb) return ra > rb;
	if (a.tier !== b.tier) return a.tier < b.tier;
	return a.clubId < b.clubId;
};

/**
 * One club of the world per player (the `pickGameClub` rule widened to the world): most minutes,
 * on a tie the higher rating (null lowest), then the higher level (lower `tier`), then the lower
 * club id. This is the start of a career: start swaps and transfers move players later. Returns
 * club id per player id; the player leaves the squads of his other clubs. Throws
 * AppError `worldSquadTooSmall` (club name, players, min) when a club (every club of `clubs`, else every club of `entries`) keeps
 * fewer than MIN_SQUAD_SIZE players, so an AI lineup cannot fail in the middle of a step.
 */
export function worldSquads(
	entries: WorldSquadEntry[],
	clubs?: { clubId: number; name: string }[],
): Map<number, number> {
	const best = new Map<number, WorldSquadEntry>();
	for (const e of entries) {
		const current = best.get(e.playerId);
		if (!current || keeps(e, current)) best.set(e.playerId, e);
	}
	const clubOf = new Map<number, number>();
	const size = new Map<number, number>();
	for (const [playerId, e] of best) {
		clubOf.set(playerId, e.clubId);
		size.set(e.clubId, (size.get(e.clubId) ?? 0) + 1);
	}
	const checked =
		clubs ??
		[...new Set(entries.map((e) => e.clubId))].map((clubId) => ({
			clubId,
			name: `#${clubId}`,
		}));
	for (const c of checked) {
		const n = size.get(c.clubId) ?? 0;
		if (n < MIN_SQUAD_SIZE) {
			throw new AppError("worldSquadTooSmall", {
				club: c.name,
				players: n,
				min: MIN_SQUAD_SIZE,
			});
		}
	}
	return clubOf;
}

/** A fixture of the world's first season with its real result (null goals = not played). */
export type SeedFixture = {
	competitionSeasonId: number;
	tier: number;
	homeClubId: number;
	awayClubId: number;
	homeGoals: number | null;
	awayGoals: number | null;
};

export type SeedSeat = {
	coachId: number;
	clubId: number;
	isHuman: boolean;
	clubName: string;
	/** club.source_key; clubs of the generated groups are "pool:<group>:<nr>" or "es:<league>:<nr>". */
	sourceKey: string | null;
};

/** The club number (its strength rank) in the source key of a club of a generated group. */
const GROUP_KEY = /^(?:pool|es):[^:]+:(\d+)$/;

/** Where a club starts a career: its place among the `clubs` of its competition. */
export type StartPlace = { tier: number; position: number; clubs: number };

/**
 * Start place of every club of the fixtures. Position in a league with results: the table of the
 * played fixtures (a club without one is last); in the pool and any other league without results:
 * the club number of its source key, the strength ramp of the generated groups (no key = last).
 * Positions can repeat (several clubs last).
 */
export function startPlaces(
	seats: Pick<SeedSeat, "clubId" | "clubName" | "sourceKey">[],
	fixtures: SeedFixture[],
): Map<number, StartPlace> {
	const seatOf = new Map(seats.map((s) => [s.clubId, s]));
	const competitions = new Map<number, SeedFixture[]>();
	for (const f of fixtures) {
		const list = competitions.get(f.competitionSeasonId);
		if (list) list.push(f);
		else competitions.set(f.competitionSeasonId, [f]);
	}
	const places = new Map<number, StartPlace>();
	for (const list of competitions.values()) {
		const tier = list[0]?.tier ?? POOL_TIER;
		const clubIds = [
			...new Set(list.flatMap((f) => [f.homeClubId, f.awayClubId])),
		];
		const results = list.flatMap((f) =>
			f.homeGoals !== null && f.awayGoals !== null
				? [{ ...f, homeGoals: f.homeGoals, awayGoals: f.awayGoals }]
				: [],
		);
		const played = new Set(
			results.flatMap((r) => [r.homeClubId, r.awayClubId]),
		);
		const table = new Map(
			leagueTable(
				results,
				[...played].map((clubId) => ({
					clubId,
					name: seatOf.get(clubId)?.clubName ?? `#${clubId}`,
				})),
			).map((r) => [r.clubId, r.position]),
		);
		for (const clubId of clubIds) {
			const nr = GROUP_KEY.exec(seatOf.get(clubId)?.sourceKey ?? "")?.[1];
			const position =
				tier === POOL_TIER || results.length === 0
					? nr === undefined
						? undefined
						: Number(nr)
					: table.get(clubId);
			places.set(clubId, {
				tier,
				position: position ?? clubIds.length,
				clubs: clubIds.length,
			});
		}
	}
	return places;
}

/**
 * Start points and rank of every seat (seedPoints by the club's start place (startPlaces), 0 for
 * the human). A club outside the fixtures gets 0 points and ranks as a pool club; a coach of a
 * background league gets his points and no rank (rankMarketCoaches).
 */
export function startRanking(
	seats: SeedSeat[],
	fixtures: (SeedFixture & { leagueApiId: number })[],
): { coachId: number; points: number; rank: number | null }[] {
	const places = startPlaces(seats, fixtures);
	const leagueOf = new Map(
		fixtures.flatMap((f) => [
			[f.homeClubId, f.leagueApiId] as const,
			[f.awayClubId, f.leagueApiId] as const,
		]),
	);
	const rows = seats.map((s) => {
		const place = places.get(s.clubId);
		return {
			coachId: s.coachId,
			clubName: s.clubName,
			tier: place?.tier ?? POOL_TIER,
			points: s.isHuman || !place ? 0 : seedPoints(place),
			leagueApiId: leagueOf.get(s.clubId) ?? null,
		};
	});
	const ranks = rankMarketCoaches(rows);
	return rows.map((r) => ({
		coachId: r.coachId,
		points: r.points,
		rank: ranks.get(r.coachId) ?? null,
	}));
}
