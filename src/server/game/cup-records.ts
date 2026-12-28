// Cup records of a career (#78): the biggest upsets (a club of a lower league knocks out a club of
// a higher one) and the furthest run per league tier, over every season of the game. One loader
// reads all played cup matches with the clubs' tiers and coaches (the super cups count only as upsets:
// a run there would be a final at once); the pure functions compose the
// records of the world and of one coach from them. Two legs are one tie: decided by the goals of
// both, one upset and one stage (the round of the second leg).

import { sql } from "drizzle-orm";

import { CUP_RULES } from "~/engine/cups";
import { cupWinner } from "~/engine/league-cup";
import type { CupId } from "~/engine/world-calendar";
import type { DbOrTx } from "~/server/db/types";
import { cupIdOf, firstLegsOf, MAX_CUP_TIER } from "./cup";

/** Entries shown per list. */
export const CUP_RECORDS_LIMIT = { upsets: 20, coachUpsets: 5 } as const;

/** One side of a cup tie: the club in its league of that season and its coach (null = vacancy). */
export type TieSide = {
	clubId: number;
	name: string;
	/** League tier of the club in the tie's season (5 = pool); null when none is found. */
	tier: number | null;
	leagueApiId: number | null;
	coach: { coachId: number; name: string } | null;
	/** Expected result of the side's coach in this match, 0..1; null without a ledger row. */
	expected: number | null;
};

/** A played cup match: a tie or one leg of it. */
export type CupTie = {
	seasonNo: number;
	cup: CupId;
	round: number;
	fixtureId: number;
	home: TieSide;
	away: TieSide;
	/** Goals after 90 or 120 minutes, without the shootout. */
	homeGoals: number;
	awayGoals: number;
	extraTime: boolean;
	penalties?: { home: number; away: number };
	/** Second leg: goals of THIS match's home and away club in the first one. */
	firstLeg?: { home: number; away: number };
};

/** A tie won by a club of a lower league (higher tier number) than the loser. */
export type CupUpset = {
	seasonNo: number;
	cup: CupId;
	round: number;
	fixtureId: number;
	winner: TieSide;
	loser: TieSide;
	tierGap: number;
	/** Goals of the tie: of both legs when it had two. */
	score: { winner: number; loser: number };
	twoLegs: boolean;
	extraTime: boolean;
	penalties?: { winner: number; loser: number };
};

/** The furthest run of a league tier in a cup; stage rounds + 1 = the cup winner. */
export type CupRun = {
	cup: CupId;
	tier: number;
	stage: number;
	club: { clubId: number; name: string };
	/** League of the holder's club in that season (null when none is found). */
	leagueApiId: number | null;
	seasonNo: number;
	coach: { coachId: number; name: string } | null;
	/** How many runs (season, club) of the tier reached the stage. */
	times: number;
};

export type CupRecords = {
	upsets: (CupUpset & { mine: boolean })[];
	runs: (CupRun & { mine: boolean })[];
};

/** Cups with runs in display order: FA Cup, League Cup, Copa del Rey (by cup id), no super cup. */
const CUP_ORDER: readonly CupId[] = Object.values(CUP_RULES)
	.filter((r) => !r.superCup)
	.map((r) => r.id);

/** The first leg of a two-legged tie: it decides nothing. */
const isFirstLeg = (t: CupTie) => CUP_RULES[t.cup].legOf(t.round) === 1;

/** Goals of the tie decided in this match: with those of the first leg, when there was one. */
const tieGoals = (t: CupTie) => ({
	home: t.homeGoals + (t.firstLeg?.home ?? 0),
	away: t.awayGoals + (t.firstLeg?.away ?? 0),
});

/**
 * The winner of the tie decided in this match by the cup rule; null for a level score without a
 * shootout winner and for a first leg.
 */
function tieWinnerSide(t: CupTie): "home" | "away" | null {
	if (isFirstLeg(t)) return null;
	const goals = tieGoals(t);
	const level = goals.home === goals.away;
	if (level && (!t.penalties || t.penalties.home === t.penalties.away)) {
		return null;
	}
	const id = cupWinner({
		home: t.home.clubId,
		away: t.away.clubId,
		homeGoals: t.homeGoals,
		awayGoals: t.awayGoals,
		...(t.penalties ? { penalties: t.penalties } : {}),
		...(t.firstLeg ? { firstLeg: t.firstLeg } : {}),
	});
	return id === t.home.clubId ? "home" : "away";
}

/** Every upset of the ties (all of them, ordered), see the order in `compareUpsets`. */
export function cupUpsets(ties: readonly CupTie[]): CupUpset[] {
	const out: CupUpset[] = [];
	for (const t of ties) {
		const side = tieWinnerSide(t);
		if (!side) continue;
		const winner = side === "home" ? t.home : t.away;
		const loser = side === "home" ? t.away : t.home;
		if (winner.tier === null || loser.tier === null) continue;
		if (winner.tier <= loser.tier) continue;
		const goals = tieGoals(t);
		out.push({
			seasonNo: t.seasonNo,
			cup: t.cup,
			round: t.round,
			fixtureId: t.fixtureId,
			winner,
			loser,
			tierGap: winner.tier - loser.tier,
			score:
				side === "home"
					? { winner: goals.home, loser: goals.away }
					: { winner: goals.away, loser: goals.home },
			twoLegs: t.firstLeg !== undefined,
			extraTime: t.extraTime,
			...(t.penalties
				? {
						penalties:
							side === "home"
								? { winner: t.penalties.home, loser: t.penalties.away }
								: { winner: t.penalties.away, loser: t.penalties.home },
					}
				: {}),
		});
	}
	return out.sort(
		(a, b) =>
			b.tierGap - a.tierGap ||
			(a.winner.expected ?? Number.POSITIVE_INFINITY) -
				(b.winner.expected ?? Number.POSITIVE_INFINITY) ||
			b.round - a.round ||
			a.seasonNo - b.seasonNo ||
			a.fixtureId - b.fixtureId,
	);
}

/** A run of a club in a cup season (before the records pick the best ones). */
type ClubRun = Omit<CupRun, "times">;

/**
 * Every (cup, season, club) run with a known tier, without the super cups. Both legs are one stage,
 * that of the second one, also while only the first is played.
 */
function allRuns(ties: readonly CupTie[]): ClubRun[] {
	type Acc = {
		cup: CupId;
		seasonNo: number;
		side: TieSide;
		round: number;
		won: boolean;
	};
	const acc = new Map<string, Acc>();
	for (const t of ties) {
		if (CUP_RULES[t.cup].superCup) continue;
		const winnerSide = tieWinnerSide(t);
		for (const s of ["home", "away"] as const) {
			const side = t[s];
			const key = `${t.cup}:${t.seasonNo}:${side.clubId}`;
			const prev = acc.get(key);
			if (!prev || t.round > prev.round) {
				acc.set(key, {
					cup: t.cup,
					seasonNo: t.seasonNo,
					side,
					round: t.round,
					won: winnerSide === s && t.round === CUP_RULES[t.cup].rounds,
				});
			}
		}
	}
	const runs: ClubRun[] = [];
	for (const a of acc.values()) {
		if (a.side.tier === null) continue;
		const { legOf, rounds } = CUP_RULES[a.cup];
		runs.push({
			cup: a.cup,
			tier: a.side.tier,
			stage: a.won ? rounds + 1 : legOf(a.round) === 1 ? a.round + 1 : a.round,
			club: { clubId: a.side.clubId, name: a.side.name },
			leagueApiId: a.side.leagueApiId,
			seasonNo: a.seasonNo,
			coach: a.side.coach,
		});
	}
	return runs;
}

/** The best stage first, then the earliest season, then the lowest club id. */
function compareRuns(a: ClubRun, b: ClubRun): number {
	return (
		b.stage - a.stage ||
		a.seasonNo - b.seasonNo ||
		a.club.clubId - b.club.clubId
	);
}

/** The best run of a group of runs with the count of runs reaching its stage. */
function bestRun(runs: readonly ClubRun[]): CupRun | null {
	const best = [...runs].sort(compareRuns)[0];
	if (!best) return null;
	return { ...best, times: runs.filter((r) => r.stage === best.stage).length };
}

/** The furthest run per cup and tier (cups in display order, tier ascending). */
export function cupRuns(ties: readonly CupTie[]): CupRun[] {
	const runs = allRuns(ties);
	const out: CupRun[] = [];
	for (const cup of CUP_ORDER) {
		const tiers = [
			...new Set(runs.filter((r) => r.cup === cup).map((r) => r.tier)),
		].sort((a, b) => a - b);
		for (const tier of tiers) {
			const best = bestRun(
				runs.filter((r) => r.cup === cup && r.tier === tier),
			);
			if (best) out.push(best);
		}
	}
	return out;
}

/** The records of the world; `mine` marks the entries of the human coach. */
export function buildCupRecords(
	ties: readonly CupTie[],
	humanCoachId: number | null,
): CupRecords {
	const isMine = (id: number | undefined) =>
		humanCoachId !== null && id === humanCoachId;
	return {
		upsets: cupUpsets(ties)
			.slice(0, CUP_RECORDS_LIMIT.upsets)
			.map((u) => ({ ...u, mine: isMine(u.winner.coach?.coachId) })),
		runs: cupRuns(ties).map((r) => ({ ...r, mine: isMine(r.coach?.coachId) })),
	};
}

/** The records of one coach: his upset wins and his furthest run per cup. */
export function coachCupRecords(
	ties: readonly CupTie[],
	coachId: number,
): { upsets: CupUpset[]; runs: CupRun[] } {
	const mine = allRuns(ties).filter((r) => r.coach?.coachId === coachId);
	const runs: CupRun[] = [];
	for (const cup of CUP_ORDER) {
		const inCup = mine.filter((r) => r.cup === cup);
		const best = bestRun(inCup);
		if (!best) continue;
		runs.push({
			...best,
			times: inCup.filter((r) => r.tier === best.tier && r.stage === best.stage)
				.length,
		});
	}
	return {
		upsets: cupUpsets(ties)
			.filter((u) => u.winner.coach?.coachId === coachId)
			.slice(0, CUP_RECORDS_LIMIT.coachUpsets),
		runs,
	};
}

/**
 * Every played cup match of a game over all its seasons, by season, cup, round and fixture; a second
 * leg with the goals of the first one. The
 * coach ledger is joined with a left join: a match at a vacancy has no row (coach and expected
 * null).
 */
export async function loadCupTies(
	db: DbOrTx,
	gameId: number,
): Promise<CupTie[]> {
	const rows = await db.execute<{
		season_no: number;
		league_api_id: number;
		fixture_id: number;
		round: number;
		home_club_id: number;
		away_club_id: number;
		home_name: string;
		away_name: string;
		home_tier: number | null;
		away_tier: number | null;
		home_league: number | null;
		away_league: number | null;
		home_coach_id: number | null;
		home_coach_name: string | null;
		home_expected: number | null;
		away_coach_id: number | null;
		away_coach_name: string | null;
		away_expected: number | null;
		home_goals: number;
		away_goals: number;
		extra_time: boolean | null;
		home_pens: number | null;
		away_pens: number | null;
	}>(
		// The league of a cup club: one probe of fixture_home_club_season_idx per cup club and
		// league of its season (every league club hosts a match), instead of every league fixture
		// of every season (#81).
		sql`with cup_club as (
				select distinct cg.season_no, x.club_id
				from dugout_game_competition cg
				join dugout_fixture cf on cf.competition_season_id = cg.competition_season_id
				cross join lateral (values (cf.home_club_id), (cf.away_club_id)) x(club_id)
				where cg.game_id = ${gameId} and cg.stage = 'cup'),
			league_club as (
				select cc.season_no, cc.club_id, lc.tier, cs.league_api_id
				from cup_club cc
				join dugout_game_competition lc
					on lc.game_id = ${gameId} and lc.season_no = cc.season_no and lc.stage = 'league'
					and lc.tier between 1 and ${MAX_CUP_TIER}
				join dugout_competition_season cs on cs.id = lc.competition_season_id
				where exists (
					select 1 from dugout_fixture lf
					where lf.home_club_id = cc.club_id
						and lf.competition_season_id = lc.competition_season_id))
			select gc.season_no, cs.league_api_id, f.id as fixture_id, f.round, f.home_club_id, f.away_club_id,
				h.name as home_name, a.name as away_name,
				hl.tier as home_tier, al.tier as away_tier,
				hl.league_api_id as home_league, al.league_api_id as away_league,
				hm.coach_id as home_coach_id, hc.name as home_coach_name, hm.expected as home_expected,
				am.coach_id as away_coach_id, ac.name as away_coach_name, am.expected as away_expected,
				r.home_goals, r.away_goals, r.extra_time, r.home_pens, r.away_pens
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			join dugout_game_result r
				on r.game_id = gc.game_id and r.season_no = gc.season_no and r.fixture_id = f.id
			join dugout_club h on h.id = f.home_club_id
			join dugout_club a on a.id = f.away_club_id
			left join league_club hl on hl.club_id = f.home_club_id and hl.season_no = gc.season_no
			left join league_club al on al.club_id = f.away_club_id and al.season_no = gc.season_no
			left join dugout_game_coach_match hm
				on hm.game_id = gc.game_id and hm.season_no = gc.season_no
				and hm.fixture_id = f.id and hm.club_id = f.home_club_id
			left join dugout_game_coach hc on hc.id = hm.coach_id
			left join dugout_game_coach_match am
				on am.game_id = gc.game_id and am.season_no = gc.season_no
				and am.fixture_id = f.id and am.club_id = f.away_club_id
			left join dugout_game_coach ac on ac.id = am.coach_id
			where gc.game_id = ${gameId} and gc.stage = 'cup'
			order by gc.season_no, cs.league_api_id desc, f.round, f.id`,
	);
	const firstLegs = firstLegsOf(rows, (r) => ({
		seasonNo: r.season_no,
		cup: cupIdOf(r.league_api_id),
		round: r.round,
		home: r.home_club_id,
		away: r.away_club_id,
	}));
	const firstLegOf = (r: (typeof rows)[number]) => {
		const first = firstLegs.get(r);
		return first
			? { firstLeg: { home: first.away_goals, away: first.home_goals } }
			: {};
	};
	return rows.map((r) => ({
		...firstLegOf(r),
		seasonNo: r.season_no,
		cup: cupIdOf(r.league_api_id),
		round: r.round,
		fixtureId: r.fixture_id,
		home: {
			clubId: r.home_club_id,
			name: r.home_name,
			tier: r.home_tier,
			leagueApiId: r.home_league,
			coach:
				r.home_coach_id !== null && r.home_coach_name !== null
					? { coachId: r.home_coach_id, name: r.home_coach_name }
					: null,
			expected: r.home_expected,
		},
		away: {
			clubId: r.away_club_id,
			name: r.away_name,
			tier: r.away_tier,
			leagueApiId: r.away_league,
			coach:
				r.away_coach_id !== null && r.away_coach_name !== null
					? { coachId: r.away_coach_id, name: r.away_coach_name }
					: null,
			expected: r.away_expected,
		},
		homeGoals: r.home_goals,
		awayGoals: r.away_goals,
		extraTime: r.extra_time ?? false,
		...(r.home_pens !== null && r.away_pens !== null
			? { penalties: { home: r.home_pens, away: r.away_pens } }
			: {}),
	}));
}
