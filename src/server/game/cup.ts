// The cups of a career season (League Cup, FA Cup, Copa del Rey in a career with Spain): per cup its competition (one per
// game, season and cup; league api id = the cup id, squad_source "game_cup", stage "cup", tier 1)
// and the fixtures of each round, created lazily in the guarded step write like the play-offs:
// round 1 in the write whose range reaches its draw position (CALENDAR.cupDrawPosition, one
// position before the cup position; at the latest the write entering the cup position), a later
// round in the write leaving the round before. Every round is revealed once its draw position is
// at most the game's reveal position (revealPosition, loadRevealPosition).
// The super cups (CupRules.superCup) are not drawn: their pairs come from the season before
// (loadSuperCupPairs). The Community Shield, at the first position of a season, is created by the
// career creation and the season start (createSeasonOpener), the Supercopa by the step writes.
// The rules (entrants, draw, winner) are in ~/engine/cups.ts; CUP_DEFS adds what the game needs
// (name, match model, rng streams). The pure part here builds a round's matches, the SQL part
// stores and reads them. Every query picks a cup by competition_season.league_api_id.

import { type SQL, sql } from "drizzle-orm";

import { cupBonus } from "~/engine/board-goal";
import {
	CAREER_COUNTRIES,
	CAREER_LEAGUES,
	type CareerCountry,
	careerLeagueOf,
} from "~/engine/career-leagues";
import {
	COPA_ENTRY_ROUNDS,
	type CopaClub,
	copaOrder,
	copaRng,
} from "~/engine/copa-del-rey";
import {
	CUP_RULES,
	type CupRules,
	isCupId,
	secondLegPairs,
} from "~/engine/cups";
import { faCupRng } from "~/engine/fa-cup";
import {
	type CupPair,
	type CupResult,
	cupRng,
	cupWinner,
} from "~/engine/league-cup";
import type { Rng } from "~/engine/rng";
import {
	communityShieldPair,
	type FinishedCupFinal,
	superCupNextRound,
	supercopaPairs,
} from "~/engine/super-cups";
import {
	CALENDAR,
	COMMUNITY_SHIELD_ID,
	COPA_DEL_REY_ID,
	type CupId,
	type CupRound,
	FA_CUP_ID,
	FIRST_LEAGUE_POSITION,
	LEAGUE_CUP_ID,
	revealPosition,
	SEASON_START_POSITION,
	SUPERCOPA_ID,
	stepOfRound,
	type WorldCalendar,
} from "~/engine/world-calendar";
import { seniorClubKeyOf } from "~/import/world/spain-clubs";
import {
	competitionSeason,
	fixture,
	gameCompetition,
} from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { loadSeasonOutcome, yearOf } from "./load-transition";
import type { StandingsGoal } from "./standings";
import { loadStartPlaces } from "./start-places";
import { finalTables } from "./transition";
import { START_COUNTRY } from "./world";

/** A cup of the game: its rules plus its competition row, match model and rng streams. */
export type CupDef = CupRules & {
	/** Name of the cup's competition_season row (the UI translates career.league.<id>). */
	name: string;
	/** League of the season whose fitted match model the cup plays (tier 2 of its country). */
	modelLeagueApiId: number;
	/** The entrants stream of a season (the same for every round, see CupRules.entrants). */
	entrantsRng(gameId: number, seasonNo: number): Rng;
	/** The draw stream of round `round` of a season. */
	drawRng(gameId: number, seasonNo: number, round: number): Rng;
};

/** The streams of a super cup: it draws nothing. */
const noRng = (): never => {
	throw new Error("cup: a super cup has no random stream");
};

/** Stream offset of the League Cup draws: rounds 1-2 take cupRng(game, season, 1) for the entrants. */
const LEAGUE_CUP_DRAW_STREAM = 100;

/** Every cup of the game by its competition id (league api id of its competition_season). */
export const CUP_DEFS: Readonly<Record<CupId, CupDef>> = {
	[LEAGUE_CUP_ID]: {
		...CUP_RULES[LEAGUE_CUP_ID],
		name: "League Cup",
		modelLeagueApiId: 40,
		entrantsRng: (gameId, seasonNo) => cupRng(gameId, seasonNo, 1),
		drawRng: (gameId, seasonNo, round) =>
			cupRng(gameId, seasonNo, LEAGUE_CUP_DRAW_STREAM + round),
	},
	[FA_CUP_ID]: {
		...CUP_RULES[FA_CUP_ID],
		name: "FA Cup",
		modelLeagueApiId: 40,
		entrantsRng: (gameId, seasonNo) => faCupRng(gameId, seasonNo, 0),
		drawRng: (gameId, seasonNo, round) => faCupRng(gameId, seasonNo, round),
	},
	[COPA_DEL_REY_ID]: {
		...CUP_RULES[COPA_DEL_REY_ID],
		name: "Copa del Rey",
		modelLeagueApiId: 141,
		// Its entrants draw nothing.
		entrantsRng: (gameId, seasonNo) => copaRng(gameId, seasonNo, 0),
		drawRng: (gameId, seasonNo, round) => copaRng(gameId, seasonNo, round),
	},
	[COMMUNITY_SHIELD_ID]: {
		...CUP_RULES[COMMUNITY_SHIELD_ID],
		name: "Community Shield",
		modelLeagueApiId: 40,
		entrantsRng: noRng,
		drawRng: noRng,
	},
	[SUPERCOPA_ID]: {
		...CUP_RULES[SUPERCOPA_ID],
		name: "Supercopa de España",
		modelLeagueApiId: 141,
		entrantsRng: noRng,
		drawRng: noRng,
	},
};

/** The cup of a competition's league api id; throws for an id that is no cup. */
export function cupIdOf(leagueApiId: number): CupId {
	if (!isCupId(leagueApiId)) {
		throw new Error(`cup: league api id ${leagueApiId} is no cup`);
	}
	return leagueApiId;
}

/** League api id of the League Cup's competition (the EFL Cup id of API-Football: no league has it). */
export const CUP_LEAGUE_API_ID = LEAGUE_CUP_ID;
/** Highest league tier whose fixtures set the cup kickoffs (the pool's dates are not used). */
const KICKOFF_MAX_TIER = 4;
/** Highest league tier any cup reads clubs from (the pool, for the FA Cup). */
export const MAX_CUP_TIER = Math.max(
	...Object.values(CUP_DEFS).flatMap((d) => d.tiers),
);

/** `fixture.source_key` of a cup match: stable for a game, cup, season, round and home club. */
export const cupSourceKey = (
	gameId: number,
	cup: CupId,
	seasonNo: number,
	round: number,
	home: number,
): string => `game:${gameId}:${seasonNo}:${cup}:cup:${round}:${home}`;

/** A league fixture of the season as the cup reads it: its league's country and tier, its kickoff. */
export type CupLeagueFixture = {
	country: string;
	tier: number;
	competitionSeasonId: number;
	round: number;
	kickoffAt: Date;
	homeClubId: number;
	awayClubId: number;
};

/** A new cup match of a round. */
export type CupMatch = {
	round: number;
	home: number;
	away: number;
	kickoffAt: Date;
	sourceKey: string;
};

/** Clubs of the leagues of `cup`'s country by tier (the tiers of `cup`), from their fixtures. */
export function cupClubsByTier(
	fixtures: CupLeagueFixture[],
	cup: CupId = LEAGUE_CUP_ID,
): Map<number, number[]> {
	const { country, tiers } = CUP_DEFS[cup];
	const byTier = new Map<number, Set<number>>();
	for (const f of fixtures) {
		if (f.country !== country || !tiers.includes(f.tier)) continue;
		const set = byTier.get(f.tier) ?? new Set<number>();
		set.add(f.homeClubId);
		set.add(f.awayClubId);
		byTier.set(f.tier, set);
	}
	return new Map([...byTier].map(([tier, clubs]) => [tier, [...clubs]]));
}

/**
 * The fixtures whose dates set the kickoffs of `cup`: the leagues of its country in tiers 1-4 (not
 * the pool's dates).
 */
export function cupCalendarFixtures(
	fixtures: CupLeagueFixture[],
	cup: CupId,
): CupLeagueFixture[] {
	const { country } = CUP_DEFS[cup];
	return fixtures.filter(
		(f) => f.country === country && f.tier <= KICKOFF_MAX_TIER,
	);
}

/**
 * Kickoff of round `round` of `cup`: halfway between the last league match of the step it follows
 * (calendar.cupSlots(cup)) and the first league match of the next step; 3 days after the former
 * when no later match exists. A round before the leagues (slot 0): 3 days before their first match.
 * Throws for a round without a slot and without league fixtures up to that step.
 */
export function cupKickoff(
	fixtures: CupLeagueFixture[],
	cup: CupId,
	round: number,
	calendar: WorldCalendar = CALENDAR,
): Date {
	const after = calendar.cupSlots(cup)[round - 1];
	if (after === undefined) {
		throw new Error(
			`cup: cup ${cup} round ${round} outside 1..${calendar.cupRounds(cup)}`,
		);
	}
	const totals = new Map<number, number>();
	for (const f of fixtures) {
		totals.set(
			f.competitionSeasonId,
			Math.max(totals.get(f.competitionSeasonId) ?? 0, f.round),
		);
	}
	if (after === 0) {
		if (fixtures.length === 0) {
			throw new Error(`cup: no league match after cup ${cup} round ${round}`);
		}
		const first = Math.min(...fixtures.map((f) => f.kickoffAt.getTime()));
		return new Date(first - 3 * 86_400_000);
	}
	let before = Number.NEGATIVE_INFINITY;
	let next = Number.POSITIVE_INFINITY;
	for (const f of fixtures) {
		const step = stepOfRound(
			f.round,
			totals.get(f.competitionSeasonId) ?? 1,
			f.country,
		);
		const t = f.kickoffAt.getTime();
		if (step <= after) before = Math.max(before, t);
		else next = Math.min(next, t);
	}
	if (!Number.isFinite(before)) {
		throw new Error(`cup: no league match before cup ${cup} round ${round}`);
	}
	return new Date(
		Number.isFinite(next) && next > before
			? before + Math.floor((next - before) / 2)
			: before + 3 * 86_400_000,
	);
}

/**
 * The matches of round `round` of `cup` (default the League Cup) in season `seasonNo` of a game:
 * entrants (CupDef.entrants with the season's entrants stream, so rounds agree on what they draw
 * from it: the League Cup's tier-2 clubs of rounds 1-2, the FA Cup's byes) from the season's clubs
 * per tier and the winners of `previous` (the played matches of round `round - 1`, ignored in round
 * 1), then the draw of the round's stream. A second leg is not drawn: the pairs of `previous` with
 * the home side swapped, whatever their results. Throws when a previous match has no winner.
 * `clubsByTier` of the Copa del Rey in a round clubs enter in: from copaOrder.
 * A super cup draws nothing: round 1 has the given `pairs` (loadSuperCupPairs), a later one the
 * winners of `previous` in the order of its pairs.
 */
export function cupRoundMatches(input: {
	gameId: number;
	seasonNo: number;
	cup?: CupId;
	round: number;
	clubsByTier: ReadonlyMap<number, readonly number[]>;
	previous: CupResult[];
	kickoffAt: Date;
	/** Round 1 of a super cup only. */
	pairs?: readonly CupPair[];
}): CupMatch[] {
	const { gameId, seasonNo, round } = input;
	const cup = input.cup ?? LEAGUE_CUP_ID;
	const def = CUP_DEFS[cup];
	const toMatches = (pairs: readonly CupPair[]): CupMatch[] =>
		pairs.map((p) => ({
			round,
			home: p.home,
			away: p.away,
			kickoffAt: input.kickoffAt,
			sourceKey: cupSourceKey(gameId, cup, seasonNo, round, p.home),
		}));
	if (def.legOf(round) === 2) return toMatches(secondLegPairs(input.previous));
	const winners = round === 1 ? [] : input.previous.map(cupWinner);
	if (def.superCup) {
		if (round > 1) return toMatches(superCupNextRound(winners));
		if (!input.pairs) throw new Error(`cup: no pairs of super cup ${cup}`);
		return toMatches(input.pairs);
	}
	const entrants = def.entrants(
		round,
		input.clubsByTier,
		winners,
		def.entrantsRng(gameId, seasonNo),
	);
	const tiers = new Map<number, number>();
	for (const [tier, clubs] of input.clubsByTier) {
		for (const club of clubs) tiers.set(club, tier);
	}
	const tierOf = (clubId: number): number => {
		const tier = tiers.get(clubId);
		if (tier === undefined) {
			throw new Error(`cup: club ${clubId} is in no tier of clubsByTier`);
		}
		return tier;
	};
	return toMatches(
		def.draw(round, entrants, tierOf, def.drawRng(gameId, seasonNo, round)),
	);
}

/**
 * The first teams of the season per tier, each tier from the best club of the season before
 * (copaOrder): its final tables, in season 1 the start places of the career. `clubsByTier` = every
 * club of the tiers this season (cupClubsByTier). Throws for a club without a place there.
 */
export async function loadCopaClubs(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	clubsByTier: ReadonlyMap<number, readonly number[]>,
): Promise<Map<number, number[]>> {
	const { country } = CUP_DEFS[COPA_DEL_REY_ID];
	const previous = new Map<number, CopaClub["previous"]>();
	if (seasonNo === 1) {
		const leagues = await tx.execute<{
			competition_season_id: number;
			league_api_id: number;
		}>(
			sql`select gc.competition_season_id, cs.league_api_id
				from dugout_game_competition gc
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				where gc.game_id = ${gameId} and gc.season_no = 1 and gc.stage = 'league'
				order by gc.competition_season_id`,
		);
		const places = await loadStartPlaces(
			tx,
			leagues.flatMap((l) => {
				const league = careerLeagueOf(l.league_api_id);
				return league.country === country
					? [
							{
								competitionSeasonId: l.competition_season_id,
								tier: league.tier,
							},
						]
					: [];
			}),
		);
		for (const [clubId, { tier, position }] of places) {
			previous.set(clubId, { tier, position });
		}
	} else {
		const outcome = await loadSeasonOutcome(tx, gameId, seasonNo - 1);
		const tables = finalTables(
			outcome.results,
			outcome.fixtures.filter(
				(f) => careerLeagueOf(f.leagueApiId).country === country,
			),
			outcome.clubs,
		);
		for (const [leagueApiId, rows] of tables) {
			const { tier } = careerLeagueOf(leagueApiId);
			for (const { clubId, position, points, goalDiff, goalsFor } of rows) {
				previous.set(clubId, { tier, position, points, goalDiff, goalsFor });
			}
		}
	}
	const ids = [...clubsByTier.values()].flat();
	const keys = await tx.execute<{ id: number; source_key: string | null }>(
		sql`select id, source_key from dugout_club
			where id = any(${`{${ids.join(",")}}`}::int[]) order by id`,
	);
	return copaClubsOf(
		clubsByTier,
		previous,
		new Map(keys.map((k) => [k.id, k.source_key])),
	);
}

/**
 * The clubs of the Copa del Rey per tier from the best one (copaOrder): the clubs of tiers 1-4 this
 * season without the reserve teams (by `sourceKeys`), with their place in the season before. Throws
 * for a club without a place.
 */
export function copaClubsOf(
	clubsByTier: ReadonlyMap<number, readonly number[]>,
	previous: ReadonlyMap<number, CopaClub["previous"]>,
	sourceKeys: ReadonlyMap<number, string | null>,
): Map<number, number[]> {
	return copaOrder(
		[...clubsByTier].flatMap(([tier, clubs]) =>
			clubs.map((clubId): CopaClub => {
				const place = previous.get(clubId);
				if (!place) {
					throw new Error(
						`cup: club ${clubId} has no place in the season before`,
					);
				}
				const reserve =
					seniorClubKeyOf(sourceKeys.get(clubId) ?? "") !== undefined;
				return { clubId, tier, reserve, previous: place };
			}),
		),
	);
}

/** The super cups with the club source keys of their real pairs of 2024/25, played in season 1. */
const FIRST_SEASON_PAIRS: ReadonlyMap<
	CupId,
	readonly (readonly [home: string, away: string])[]
> = new Map([
	[COMMUNITY_SHIELD_ID, [["of:manchester-city-fc", "of:manchester-united-fc"]]],
	[
		SUPERCOPA_ID,
		[
			["of:real-madrid-cf", "of:rcd-mallorca"],
			["of:athletic-club", "of:fc-barcelona"],
		],
	],
]);

/**
 * The real pairs of super cup `cup` in season 1 among the clubs of its country's top league (club id
 * by source key); null when any of them is not there.
 */
export function firstSeasonPairs(
	cup: CupId,
	topClubs: ReadonlyMap<string, number>,
): CupPair[] | null {
	const pairs: CupPair[] = [];
	for (const [homeKey, awayKey] of FIRST_SEASON_PAIRS.get(cup) ?? []) {
		const home = topClubs.get(homeKey);
		const away = topClubs.get(awayKey);
		if (home === undefined || away === undefined) return null;
		pairs.push({ home, away });
	}
	return pairs.length > 0 ? pairs : null;
}

/**
 * The pairs of round 1 of super cup `cup` from the season before: `table` = the clubs of the top league
 * of its country, champion first; `final` = the final of the country's main cup (FA Cup, Copa del
 * Rey), null when there was none.
 */
export function superCupPairs(
	cup: CupId,
	table: readonly number[],
	final: FinishedCupFinal | null,
): CupPair[] {
	switch (cup) {
		case COMMUNITY_SHIELD_ID:
			return communityShieldPair({ table, cupWinner: final?.winner ?? null });
		case SUPERCOPA_ID:
			return supercopaPairs({ table, cupFinal: final });
		default:
			throw new Error(`cup: cup ${cup} is no super cup`);
	}
}

/** The clubs of a cup final by its result; null without a final or before it is played. */
export function finishedFinalOf(
	final: CupFinal | undefined,
): FinishedCupFinal | null {
	const winner = final ? cupFinalWinner(final) : null;
	if (!final || winner === null) return null;
	const { home, away } = final;
	return {
		winner,
		runnerUp: winner === home.clubId ? away.clubId : home.clubId,
	};
}

/**
 * The pairs of round 1 of super cup `cup` in season `seasonNo` of a game. Season 1: the real ones of
 * 2024/25 (firstSeasonPairs), else by the start places of the top league as without a cup final.
 * Later: from the final table of the top league and the cup final of the season before. `tables` =
 * those tables when the caller has them (club ids, champion first, by league api id).
 */
export async function loadSuperCupPairs(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	cup: CupId,
	tables?: Readonly<Record<number, readonly number[]>>,
): Promise<CupPair[]> {
	const { country } = CUP_DEFS[cup];
	const top = CAREER_LEAGUES.find(
		(l) => l.country === country && l.tier === 1,
	)?.leagueApiId;
	if (top === undefined) throw new Error(`cup: ${country} has no top league`);
	if (seasonNo === 1) {
		const [league] = await tx.execute<{ competition_season_id: number }>(
			sql`select gc.competition_season_id
				from dugout_game_competition gc
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				where gc.game_id = ${gameId} and gc.season_no = 1 and gc.stage = 'league'
					and cs.league_api_id = ${top}`,
		);
		if (!league) throw new Error(`cup: game ${gameId} has no league ${top}`);
		const clubs = await tx.execute<{ id: number; source_key: string }>(
			sql`select id, source_key from dugout_club
				where source_key is not null and id in (
					select home_club_id from dugout_fixture
					where competition_season_id = ${league.competition_season_id})`,
		);
		const real = firstSeasonPairs(
			cup,
			new Map(clubs.map((c) => [c.source_key, c.id])),
		);
		if (real) return real;
		const places = await loadStartPlaces(tx, [
			{ competitionSeasonId: league.competition_season_id, tier: 1 },
		]);
		const table = [...places]
			.sort(([a, x], [b, y]) => x.position - y.position || a - b)
			.map(([clubId]) => clubId);
		return superCupPairs(cup, table, null);
	}
	let table = tables?.[top];
	if (!table) {
		const outcome = await loadSeasonOutcome(tx, gameId, seasonNo - 1);
		table = finalTables(
			outcome.results,
			outcome.fixtures.filter((f) => f.leagueApiId === top),
			outcome.clubs,
		)
			.get(top)
			?.map((r) => r.clubId);
	}
	if (!table) {
		throw new Error(
			`cup: game ${gameId} season ${seasonNo - 1} has no league ${top}`,
		);
	}
	const [final] = await loadCupFinals(
		tx,
		gameId,
		seasonNo - 1,
		cup === COMMUNITY_SHIELD_ID ? FA_CUP_ID : COPA_DEL_REY_ID,
	);
	return superCupPairs(cup, table, finishedFinalOf(final));
}

/**
 * The cup rounds played at `position` of a season (CALENDAR.cupsAt) without a cup the season does not
 * have: a cup of another country than START_COUNTRY is missing in a career without that country and
 * in the season a career from before the cup was in. A missing cup of START_COUNTRY stays in the
 * list, it is an error of the caller's step.
 */
export async function loadCupsPlayedAt(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	position: number,
): Promise<CupRound[]> {
	const played: CupRound[] = [];
	for (const at of CALENDAR.cupsAt(position)) {
		if (
			CUP_DEFS[at.cup].country === START_COUNTRY ||
			(await loadCupCompetitionId(tx, gameId, seasonNo, at.cup)) !== null
		) {
			played.push(at);
		}
	}
	return played;
}

/** The league fixtures of a season of a game (every tier a cup reads, pool included). */
async function loadCupLeagueFixtures(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<CupLeagueFixture[]> {
	const rows = await tx.execute<{
		league_api_id: number;
		tier: number;
		competition_season_id: number;
		round: number;
		kickoff_at: Date | string;
		home_club_id: number;
		away_club_id: number;
	}>(
		sql`select cs.league_api_id, gc.tier, f.competition_season_id, f.round, f.kickoff_at,
				f.home_club_id, f.away_club_id
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'
				and gc.tier between 1 and ${MAX_CUP_TIER}
			order by f.id`,
	);
	// Resolved once per league: there are thousands of fixture rows.
	const countries = new Map<number, string>();
	return rows.map((r) => {
		let country = countries.get(r.league_api_id);
		if (country === undefined) {
			country = careerLeagueOf(r.league_api_id).country;
			countries.set(r.league_api_id, country);
		}
		return {
			country,
			tier: r.tier,
			competitionSeasonId: r.competition_season_id,
			round: r.round,
			kickoffAt: new Date(r.kickoff_at),
			homeClubId: r.home_club_id,
			awayClubId: r.away_club_id,
		};
	});
}

/**
 * The cups whose round 1 a step write from position `from` to position `next` (same season) may
 * draw: the write starts before the cup position and its range reaches the draw position. It covers
 * the write entering the draw position, a write that jumps over it (a league pausing there) and,
 * for a career saved at the draw position before round 1 was drawn there, the write entering the
 * cup position. The caller draws only a cup whose competition does not exist yet. `countries` = the
 * countries with leagues in the season: a cup of another one is never due. The Community Shield is
 * never due either: no write starts before its position (createSeasonOpener).
 */
export function cupFirstRoundsDue(
	from: number,
	next: number,
	calendar: WorldCalendar = CALENDAR,
	countries: readonly CareerCountry[] = CAREER_COUNTRIES,
): CupId[] {
	return calendar.cups.filter(
		(cup) =>
			countries.includes(CUP_DEFS[cup].country) &&
			from < calendar.positionOfCupRound(cup, 1) &&
			next >= calendar.cupDrawPosition(cup, 1),
	);
}

/**
 * The reveal position of a game (revealPosition): its season and current position, and the rounds
 * and country of the human's league in that season (none while he is unemployed). The league is read from the
 * game's league competitions only (stage 'league'), never from a cup row.
 */
export async function loadRevealPosition(
	tx: DbOrTx,
	gameId: number,
): Promise<{ seasonNo: number; position: number } | null> {
	const [g] = await tx.execute<{
		season_no: number;
		current_round: number;
		club_id: number | null;
	}>(
		sql`select g.season_no, g.current_round, c.club_id
			from dugout_game g
			left join dugout_game_coach c on c.game_id = g.id and c.is_human
			where g.id = ${gameId}`,
	);
	if (!g) return null;
	let position = g.current_round;
	if (g.club_id !== null) {
		// The human's league competition of the season (as loadCareer's own competition).
		const [r] = await tx.execute<{
			league_api_id: number;
			total_rounds: number;
		}>(
			sql`select cs.league_api_id, max(f.round) as total_rounds
				from dugout_fixture f
				join dugout_competition_season cs on cs.id = f.competition_season_id
				where f.competition_season_id = (
					select gc.competition_season_id
					from dugout_game_competition gc
					where gc.game_id = ${gameId} and gc.season_no = ${g.season_no}
						and gc.stage = 'league'
						and exists (
							select 1 from dugout_fixture f2
							where f2.competition_season_id = gc.competition_season_id
								and (f2.home_club_id = ${g.club_id} or f2.away_club_id = ${g.club_id})
						)
					limit 1
				)
				group by cs.league_api_id`,
		);
		if (r) {
			position = revealPosition(
				g.current_round,
				Number(r.total_rounds),
				careerLeagueOf(r.league_api_id).country,
			);
		}
	}
	return { seasonNo: g.season_no, position };
}

/** The cup competitions of a season of a game by cup (a cup is missing before its round 1 is drawn). */
export async function loadCupCompetitionIds(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<Map<CupId, number>> {
	const rows = await tx.execute<{
		competition_season_id: number;
		league_api_id: number;
	}>(
		sql`select gc.competition_season_id, cs.league_api_id
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'cup'`,
	);
	return new Map(
		rows.map((r) => [cupIdOf(r.league_api_id), r.competition_season_id]),
	);
}

/** The competition of `cup` in a season of a game; null before its round 1 is drawn. */
export async function loadCupCompetitionId(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	cup: CupId,
): Promise<number | null> {
	const [r] = await tx.execute<{ competition_season_id: number }>(
		sql`select gc.competition_season_id
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'cup'
				and cs.league_api_id = ${cup}`,
	);
	return r?.competition_season_id ?? null;
}

/** The competition of `cup` in a season, created with its game_competition row when missing. */
export async function ensureCupCompetition(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	cup: CupId,
	days: { startsOn: string; endsOn: string },
): Promise<number> {
	const def = CUP_DEFS[cup];
	const existing = await loadCupCompetitionId(tx, gameId, seasonNo, cup);
	if (existing !== null) return existing;
	const [model] = await tx.execute<{
		country: string | null;
		strength_beta: number | null;
		log_base_goals: number | null;
	}>(
		sql`select cs.country, cs.strength_beta, cs.log_base_goals
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'
				and cs.league_api_id = ${def.modelLeagueApiId}`,
	);
	if (!model) {
		throw new Error(
			`cup: game ${gameId} season ${seasonNo} has no league ${def.modelLeagueApiId}`,
		);
	}
	const season = yearOf(seasonNo);
	const [added] = await tx
		.insert(competitionSeason)
		.values({
			gameId,
			leagueApiId: cup,
			season,
			squadSource: "game_cup",
			name: def.name,
			country: model.country,
			strengthBeta:
				model.strength_beta === null ? null : Number(model.strength_beta),
			logBaseGoals:
				model.log_base_goals === null ? null : Number(model.log_base_goals),
			startsOn: days.startsOn,
			endsOn: days.endsOn,
		})
		.onConflictDoNothing()
		.returning({ id: competitionSeason.id });
	let id = added?.id;
	if (id === undefined) {
		const [row] = await tx.execute<{ id: number }>(
			sql`select id from dugout_competition_season
				where game_id = ${gameId} and league_api_id = ${cup}
					and season = ${season} and squad_source = 'game_cup'`,
		);
		id = row?.id;
	}
	if (id === undefined) {
		throw new Error(`cup: cup ${cup} of game ${gameId} not created`);
	}
	await tx
		.insert(gameCompetition)
		.values({
			gameId,
			seasonNo,
			tier: 1,
			competitionSeasonId: id,
			stage: "cup",
		})
		.onConflictDoNothing();
	return id;
}

/**
 * The matches of round `round` of `cup` (its competition of the season) with their results
 * (game_result), a second leg with the goals of the first one. Throws for a match without a result.
 */
export async function loadCupResults(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	cup: CupId,
	competitionSeasonId: number,
	round: number,
): Promise<(CupResult & { fixtureId: number })[]> {
	const firstLegs =
		CUP_DEFS[cup].legOf(round) === 2
			? await loadCupResults(
					tx,
					gameId,
					seasonNo,
					cup,
					competitionSeasonId,
					round - 1,
				)
			: null;
	const rows = await tx.execute<{
		fixture_id: number;
		home_club_id: number;
		away_club_id: number;
		home_goals: number | null;
		away_goals: number | null;
		home_pens: number | null;
		away_pens: number | null;
	}>(
		sql`select f.id as fixture_id, f.home_club_id, f.away_club_id, r.home_goals, r.away_goals,
				r.home_pens, r.away_pens
			from dugout_fixture f
			left join dugout_game_result r
				on r.game_id = ${gameId} and r.season_no = ${seasonNo} and r.fixture_id = f.id
			where f.competition_season_id = ${competitionSeasonId} and f.round = ${round}
			order by f.id`,
	);
	return rows.map((r) => {
		if (r.home_goals === null || r.away_goals === null) {
			throw new Error(
				`cup: fixture ${r.fixture_id} of round ${round} has no result`,
			);
		}
		const first = firstLegs?.find(
			(f) => f.home === r.away_club_id && f.away === r.home_club_id,
		);
		if (firstLegs && !first) {
			throw new Error(`cup: fixture ${r.fixture_id} has no first leg`);
		}
		return {
			fixtureId: r.fixture_id,
			home: r.home_club_id,
			away: r.away_club_id,
			homeGoals: r.home_goals,
			awayGoals: r.away_goals,
			...(first
				? { firstLeg: { home: first.awayGoals, away: first.homeGoals } }
				: {}),
			...(r.home_pens !== null && r.away_pens !== null
				? { penalties: { home: r.home_pens, away: r.away_pens } }
				: {}),
		};
	});
}

/**
 * Round `round` of `cup` in season `seasonNo` of a game, inside a step write before it (round 1
 * in the write reaching its draw position, cupFirstRoundsDue; a later round after the round before):
 * round 1 also creates the cup's competition (model of modelLeagueApiId in the season) and its
 * game_competition row; a later round draws the winners of the round before (their results must
 * be written), a second leg repeats its pairs. A super cup takes its pairs from the season before
 * (loadSuperCupPairs, `tables` as there). The fixtures are inserted with on conflict do nothing on
 * source_key, so a repeated write adds none. Returns the pairs.
 */
export async function createCupRound(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	cup: CupId,
	round: number,
	tables?: Readonly<Record<number, readonly number[]>>,
): Promise<{ home: number; away: number }[]> {
	const def = CUP_DEFS[cup];
	const leagueFixtures = await loadCupLeagueFixtures(tx, gameId, seasonNo);
	const calendarFixtures = cupCalendarFixtures(leagueFixtures, cup);
	const kickoffAt = cupKickoff(calendarFixtures, cup, round);
	let competitionSeasonId: number;
	if (round === 1) {
		const dayOf = (d: Date) => d.toISOString().slice(0, 10);
		competitionSeasonId = await ensureCupCompetition(
			tx,
			gameId,
			seasonNo,
			cup,
			{
				startsOn: dayOf(kickoffAt),
				endsOn: dayOf(cupKickoff(calendarFixtures, cup, def.rounds)),
			},
		);
	} else {
		const id = await loadCupCompetitionId(tx, gameId, seasonNo, cup);
		if (id === null) {
			throw new Error(
				`cup: game ${gameId} season ${seasonNo} has no cup ${cup} before round ${round}`,
			);
		}
		competitionSeasonId = id;
	}
	const clubsByTier = cupClubsByTier(leagueFixtures, cup);
	const matches = cupRoundMatches({
		gameId,
		seasonNo,
		cup,
		round,
		clubsByTier:
			cup === COPA_DEL_REY_ID && COPA_ENTRY_ROUNDS.includes(round)
				? await loadCopaClubs(tx, gameId, seasonNo, clubsByTier)
				: clubsByTier,
		previous:
			round === 1
				? []
				: await loadCupResults(
						tx,
						gameId,
						seasonNo,
						cup,
						competitionSeasonId,
						round - 1,
					),
		kickoffAt,
		...(def.superCup && round === 1
			? { pairs: await loadSuperCupPairs(tx, gameId, seasonNo, cup, tables) }
			: {}),
	});
	await tx
		.insert(fixture)
		.values(
			matches.map((m) => ({
				sourceKey: m.sourceKey,
				competitionSeasonId,
				round: m.round,
				kickoffAt: m.kickoffAt,
				status: "NS",
				homeClubId: m.home,
				awayClubId: m.away,
			})),
		)
		.onConflictDoNothing({ target: fixture.sourceKey });
	// The draw is deterministic (seed of game, season and round, results of the round before), so
	// on a repeat these are the pairs already stored.
	return matches.map((m) => ({ home: m.home, away: m.away }));
}

/**
 * Test hook of the career creation, the season start and the step writes, for career:smoke only (the
 * routers never pass it): false = a career without the super cups, whose seasons start at league
 * step 1 as they did before them.
 */
export type SuperCupHook = { superCups?: boolean };

/** Position a season starts at: every write of a career creation and a season start uses this one. */
export const seasonStartOf = (hooks: SuperCupHook): number =>
	hooks.superCups === false ? FIRST_LEAGUE_POSITION : SEASON_START_POSITION;

/**
 * The cup rounds played at the start position of a season (`start`, seasonStartOf), created with the
 * season: the Community Shield, none when the season starts with the leagues. `tables` = the final
 * tables of the season before (loadSuperCupPairs).
 */
export async function createSeasonOpener(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	start: number,
	tables?: Readonly<Record<number, readonly number[]>>,
): Promise<void> {
	for (const { cup, round } of CALENDAR.cupsAt(start)) {
		await createCupRound(tx, gameId, seasonNo, cup, round, tables);
	}
}

/**
 * The first leg of every second leg among `rows` (CupRules.legOf), keyed by the row of the second
 * leg: the match of the round before in the same cup and season with the home side swapped. `rows`
 * hold whole rounds of the cups; throws for a second leg without its first one.
 */
export function firstLegsOf<T>(
	rows: readonly T[],
	matchOf: (row: T) => {
		seasonNo: number;
		cup: CupId;
		round: number;
		home: number;
		away: number;
	},
): Map<T, T> {
	const keyOf = (m: ReturnType<typeof matchOf>) =>
		[m.seasonNo, m.cup, m.round, m.home, m.away].join(":");
	const firstLegs = new Map<string, T>();
	for (const row of rows) {
		const m = matchOf(row);
		if (CUP_RULES[m.cup].legOf(m.round) === 1) firstLegs.set(keyOf(m), row);
	}
	const out = new Map<T, T>();
	for (const row of rows) {
		const m = matchOf(row);
		if (CUP_RULES[m.cup].legOf(m.round) !== 2) continue;
		const first = firstLegs.get(
			keyOf({ ...m, round: m.round - 1, home: m.away, away: m.home }),
		);
		if (first === undefined) {
			throw new Error(
				`cup: no first leg of clubs ${m.home} and ${m.away} in cup ${m.cup}`,
			);
		}
		out.set(row, first);
	}
	return out;
}

/** A cup match of the current season with the clubs' names and its result (null = not played). */
export type CupMatchRow = {
	/** The cup of the match. */
	cup: CupId;
	fixtureId: number;
	round: number;
	kickoffAt: Date;
	homeClubId: number;
	awayClubId: number;
	homeName: string;
	awayName: string;
	/** League (api id) of the home club in the game's season; null when none is found. */
	homeLeagueApiId: number | null;
	awayLeagueApiId: number | null;
	/** Second leg: goals of THIS match's home and away club in the first one; missing = a single match or a first leg. */
	firstLeg?: { home: number; away: number };
	result: {
		/** Goals after 90 or 120 minutes, without the shootout. */
		homeGoals: number;
		awayGoals: number;
		extraTime: boolean;
		penalties?: { home: number; away: number };
	} | null;
};

/**
 * Every drawn match of the cups of a game's season (only `cup` when given) with its result, by
 * cup, round and fixture. Clubs of every league tier get their league (pool included).
 */
export async function loadCupMatches(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
	cup?: CupId,
): Promise<CupMatchRow[]> {
	const rows = await db.execute<{
		league_api_id: number;
		fixture_id: number;
		round: number;
		kickoff_at: Date | string;
		home_club_id: number;
		away_club_id: number;
		home_name: string;
		away_name: string;
		home_league: number | null;
		away_league: number | null;
		home_goals: number | null;
		away_goals: number | null;
		extra_time: boolean | null;
		home_pens: number | null;
		away_pens: number | null;
	}>(
		sql`with league_club as (
				select distinct x.club_id, cs.league_api_id
				from dugout_game_competition lc
				join dugout_competition_season cs on cs.id = lc.competition_season_id
				join dugout_fixture lf on lf.competition_season_id = lc.competition_season_id
				cross join lateral (values (lf.home_club_id), (lf.away_club_id)) x(club_id)
				where lc.game_id = ${gameId} and lc.season_no = ${seasonNo} and lc.stage = 'league'
					and lc.tier between 1 and ${MAX_CUP_TIER})
			select cs.league_api_id, f.id as fixture_id, f.round, f.kickoff_at, f.home_club_id, f.away_club_id,
				h.name as home_name, a.name as away_name,
				hl.league_api_id as home_league, al.league_api_id as away_league,
				r.home_goals, r.away_goals, r.extra_time, r.home_pens, r.away_pens
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			join dugout_club h on h.id = f.home_club_id
			join dugout_club a on a.id = f.away_club_id
			left join league_club hl on hl.club_id = f.home_club_id
			left join league_club al on al.club_id = f.away_club_id
			left join dugout_game_result r
				on r.game_id = gc.game_id and r.season_no = gc.season_no and r.fixture_id = f.id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'cup'
				and (${cup ?? null}::int is null or cs.league_api_id = ${cup ?? null}::int)
			order by cs.league_api_id desc, f.round, f.id`,
	);
	const firstLegs = firstLegsOf(rows, (r) => ({
		seasonNo,
		cup: cupIdOf(r.league_api_id),
		round: r.round,
		home: r.home_club_id,
		away: r.away_club_id,
	}));
	const firstLegOf = (r: (typeof rows)[number]) => {
		const first = firstLegs.get(r);
		return first && first.home_goals !== null && first.away_goals !== null
			? { firstLeg: { home: first.away_goals, away: first.home_goals } }
			: {};
	};
	return rows.map((r) => ({
		...firstLegOf(r),
		cup: cupIdOf(r.league_api_id),
		fixtureId: r.fixture_id,
		round: r.round,
		kickoffAt: new Date(r.kickoff_at),
		homeClubId: r.home_club_id,
		awayClubId: r.away_club_id,
		homeName: r.home_name,
		awayName: r.away_name,
		homeLeagueApiId: r.home_league,
		awayLeagueApiId: r.away_league,
		result:
			r.home_goals !== null && r.away_goals !== null
				? {
						homeGoals: r.home_goals,
						awayGoals: r.away_goals,
						extraTime: r.extra_time ?? false,
						...(r.home_pens !== null && r.away_pens !== null
							? { penalties: { home: r.home_pens, away: r.away_pens } }
							: {}),
					}
				: null,
	}));
}

/**
 * Goals of the game's cup competitions in one season (only `cup` when given) with the scorer's
 * name (null scorer = unknown).
 */
export async function loadCupGoals(
	db: DbOrTx,
	gameId: number,
	seasonNo: number,
	cup?: CupId,
): Promise<StandingsGoal[]> {
	const rows = await db.execute<{
		fixture_id: number;
		minute: number;
		side: "home" | "away";
		player_id: number | null;
		player_name: string | null;
	}>(
		sql`select g.fixture_id, g.minute, g.side, g.player_id, p.name as player_name
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			join dugout_game_goal g on g.fixture_id = f.id
				and g.game_id = gc.game_id and g.season_no = gc.season_no
			left join dugout_player p on p.id = g.player_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'cup'
				and (${cup ?? null}::int is null or cs.league_api_id = ${cup ?? null}::int)
			order by g.fixture_id, g.seq`,
	);
	return rows.map((r) => ({
		fixtureId: r.fixture_id,
		minute: r.minute,
		side: r.side,
		playerId: r.player_id,
		playerName: r.player_name,
	}));
}

/** A club of a cup final with its name. */
export type CupFinalClub = { clubId: number; name: string };

/** The final (last round) of a season's cup with its result, as the summary and the dashboards read it. */
export type CupFinal = {
	/** The cup of the final. */
	cup: CupId;
	seasonNo: number;
	fixtureId: number;
	home: CupFinalClub;
	away: CupFinalClub;
	/** League (api id) of the home club in the final's season; null when none is found. */
	homeLeagueApiId: number | null;
	awayLeagueApiId: number | null;
	/** Goals after 90 or 120 minutes, extra time and the shootout; null = not played. */
	result: {
		homeGoals: number;
		awayGoals: number;
		extraTime: boolean;
		homePens: number | null;
		awayPens: number | null;
	} | null;
};

/** Club id of the winner of a cup final (cupWinner); null before it is played. */
export function cupFinalWinner(final: CupFinal): number | null {
	const r = final.result;
	if (!r) return null;
	return cupWinner({
		home: final.home.clubId,
		away: final.away.clubId,
		homeGoals: r.homeGoals,
		awayGoals: r.awayGoals,
		...(r.homePens !== null && r.awayPens !== null
			? { penalties: { home: r.homePens, away: r.awayPens } }
			: {}),
	});
}

/**
 * The trophy bonus of a played cup final: the winner club's current coach (seats as loadSeats
 * reads them: employed coaches only) and cupBonus of the final's cup and the tier of the club's
 * league in that season. Null before the final is played or when the winner has no coach; throws
 * for a winner without a league tier.
 */
export function cupTrophyBonus(
	final: CupFinal,
	seats: readonly { coachId: number; clubId: number; tier: number | null }[],
): { coachId: number; clubId: number; cupDelta: number } | null {
	const winner = cupFinalWinner(final);
	if (winner === null) return null;
	const seat = seats.find((s) => s.clubId === winner);
	if (!seat) return null;
	if (seat.tier === null) {
		throw new Error(`cup: winner ${winner} has no league in the season`);
	}
	return {
		coachId: seat.coachId,
		clubId: winner,
		cupDelta: cupBonus(seat.tier, final.cup),
	};
}

/**
 * cup_delta of the season row of the coach who gets the trophy bonus of `final` (cupTrophyBonus):
 * the sum of the bonuses of every played final of the season `finals` won by the same club with
 * him in charge, `final` itself plus each other one whose fixture he coached (`coachedFixtures`,
 * his ledger rows with that club). A coach winning both cups gets the sum; recomputed from the
 * finals, so a repeated write gives the same value. Null when `final` gives no bonus.
 */
export function seasonCupDelta(
	final: CupFinal,
	finals: readonly CupFinal[],
	seats: readonly { coachId: number; clubId: number; tier: number | null }[],
	coachedFixtures: ReadonlySet<number>,
): { coachId: number; clubId: number; cupDelta: number } | null {
	const bonus = cupTrophyBonus(final, seats);
	if (!bonus) return null;
	let cupDelta = bonus.cupDelta;
	for (const f of finals) {
		if (f.cup === final.cup || f.seasonNo !== final.seasonNo) continue;
		if (cupFinalWinner(f) !== bonus.clubId) continue;
		if (!coachedFixtures.has(f.fixtureId)) continue;
		cupDelta += cupTrophyBonus(f, seats)?.cupDelta ?? 0;
	}
	return { ...bonus, cupDelta };
}

/** `(values (cup, rounds), ...)` of every cup: the round of its final. */
const finalRounds = () =>
	sql.join(
		Object.values(CUP_DEFS).map((d) => sql`(${d.id}::int, ${d.rounds}::int)`),
		sql`, `,
	);

/**
 * The cup finals of a game (every season, or only `seasonNo`; every cup, or only `cup`), each its
 * cup's own last round, with their results; by season, then by cup id, the highest first.
 */
export async function loadCupFinals(
	db: DbOrTx,
	gameId: number,
	seasonNo?: number,
	cup?: CupId,
): Promise<CupFinal[]> {
	// The club's league in the final's season, probed as in loadCupTies (a league club hosts a
	// fixture); a scalar subquery keeps one row per final.
	const leagueOf = (club: SQL) =>
		sql`(select ls.league_api_id
			from dugout_game_competition lc
			join dugout_competition_season ls on ls.id = lc.competition_season_id
			where lc.game_id = gc.game_id and lc.season_no = gc.season_no and lc.stage = 'league'
				and lc.tier between 1 and ${MAX_CUP_TIER}
				and exists (
					select 1 from dugout_fixture lf
					where lf.home_club_id = ${club}
						and lf.competition_season_id = lc.competition_season_id)
			limit 1)`;
	const rows = await db.execute<{
		league_api_id: number;
		season_no: number;
		fixture_id: number;
		home_club_id: number;
		home_name: string;
		away_club_id: number;
		away_name: string;
		home_league: number | null;
		away_league: number | null;
		home_goals: number | null;
		away_goals: number | null;
		extra_time: boolean | null;
		home_pens: number | null;
		away_pens: number | null;
	}>(
		sql`select cs.league_api_id, gc.season_no, f.id as fixture_id, f.home_club_id,
				h.name as home_name, f.away_club_id, a.name as away_name, r.home_goals, r.away_goals,
				r.extra_time, r.home_pens, r.away_pens,
				${leagueOf(sql`f.home_club_id`)} as home_league,
				${leagueOf(sql`f.away_club_id`)} as away_league
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join (values ${finalRounds()}) lr(cup, rounds) on lr.cup = cs.league_api_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				and f.round = lr.rounds
			join dugout_club h on h.id = f.home_club_id
			join dugout_club a on a.id = f.away_club_id
			left join dugout_game_result r
				on r.game_id = gc.game_id and r.season_no = gc.season_no and r.fixture_id = f.id
			where gc.game_id = ${gameId} and gc.stage = 'cup'
				and (${seasonNo ?? null}::int is null or gc.season_no = ${seasonNo ?? null}::int)
				and (${cup ?? null}::int is null or cs.league_api_id = ${cup ?? null}::int)
			order by gc.season_no, cs.league_api_id desc, f.id`,
	);
	return rows.map((r) => ({
		cup: cupIdOf(r.league_api_id),
		seasonNo: r.season_no,
		fixtureId: r.fixture_id,
		home: { clubId: r.home_club_id, name: r.home_name },
		away: { clubId: r.away_club_id, name: r.away_name },
		homeLeagueApiId: r.home_league,
		awayLeagueApiId: r.away_league,
		result:
			r.home_goals !== null && r.away_goals !== null
				? {
						homeGoals: r.home_goals,
						awayGoals: r.away_goals,
						extraTime: r.extra_time ?? false,
						homePens: r.home_pens,
						awayPens: r.away_pens,
					}
				: null,
	}));
}

/**
 * The trophy bonus of `cup` in season `seasonNo`, in the transaction of the step write that leaves
 * the cup's final position (after its result and ledger rows are written): cup_delta =
 * seasonCupDelta on the season row of the winner club's current coach with that club (the sum of
 * his trophy bonuses of the season). Like the goal and move bonuses it lives on that row only (a
 * coach without one gets none). Returns the number of rows changed; 0 on a repeated call (the
 * value is already stored).
 */
export async function awardCupBonus(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	cup: CupId,
	seats: readonly { coachId: number; clubId: number; tier: number | null }[],
): Promise<number> {
	const finals = await loadCupFinals(tx, gameId, seasonNo);
	const final = finals.find((f) => f.cup === cup);
	if (!final) {
		throw new Error(
			`cup: game ${gameId} season ${seasonNo} has no final of cup ${cup}`,
		);
	}
	const winner = cupTrophyBonus(final, seats);
	if (!winner) return 0;
	const coached = await tx.execute<{ fixture_id: number }>(
		sql`select fixture_id from dugout_game_coach_match
			where game_id = ${gameId} and season_no = ${seasonNo}
				and coach_id = ${winner.coachId} and club_id = ${winner.clubId}
				and fixture_id in (${sql.join(
					finals.map((f) => sql`${f.fixtureId}`),
					sql`, `,
				)})`,
	);
	const bonus = seasonCupDelta(
		final,
		finals,
		seats,
		new Set(coached.map((r) => r.fixture_id)),
	);
	if (!bonus) return 0;
	const updated = await tx.execute(
		sql`update dugout_game_coach_season set cup_delta = ${bonus.cupDelta}::float8
			where game_id = ${gameId} and season_no = ${seasonNo} and coach_id = ${bonus.coachId}
				and club_id = ${bonus.clubId} and cup_delta is distinct from ${bonus.cupDelta}::float8
			returning coach_id`,
	);
	return updated.length;
}
