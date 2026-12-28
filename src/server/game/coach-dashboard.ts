// Coach dashboard model: pure functions on rows in memory (no DB), `assembleCoachDashboard` that
// puts them together, and at the end the loader `loadCoachDashboard` (thin SQL, a few queries).
// The definitions are those of context/changes/coach-dashboard/plan.md.

import { sql } from "drizzle-orm";
import { ageAt } from "~/engine/player-development";
import {
	COMMUNITY_SHIELD_ID,
	COPA_DEL_REY_ID,
	type CupId,
	FA_CUP_ID,
	LEAGUE_CUP_ID,
	SUPERCOPA_ID,
} from "~/engine/world-calendar";
import type { Db } from "~/import/api-football/load";
import { type GoalView, loadPlayerGoal } from "./coach-goals";
import {
	type CoachSpell,
	coachSpells,
	loadCoachSpells,
	type SpellRow,
} from "./coach-history";
import { type CupFinal, cupFinalWinner, loadCupFinals } from "./cup";
import {
	type CupRun,
	type CupTie,
	type CupUpset,
	coachCupRecords,
	loadCupTies,
} from "./cup-records";
import {
	type ClubLeague,
	type ClubMatchRow,
	type LedgerRow,
	loadClubLeague,
	loadMatches,
	loadSeasons,
	loadTableStanding,
	type SeasonRow,
	type TableStanding,
} from "./dashboard-data";
import { seasonYearOf } from "./development";
import { coachEffectOf } from "./ranking";
import { POOL_TIER } from "./world";

export type { ClubMatchRow, LedgerRow, SeasonRow, TableStanding };

/** A player in the coach's matches (any club he led): rated appearances, average rating in tenths, goals, assists. */
export type PlayerRow = {
	playerId: number;
	name: string;
	apps: number;
	avgTenths: number;
	goals: number;
	assists: number;
};

export type MatchResult = "W" | "D" | "L";

export type MatchOutcome = {
	seasonNo: number;
	step: number;
	fixtureId: number;
	result: MatchResult;
};

/** Minimum of rated appearances to enter the top players. */
export const TOP_PLAYER_MIN_APPS = 10;
export const TOP_PLAYERS = 5;
/** Series that count as achievements. */
export const UNBEATEN_ACHIEVEMENT = 10;
export const WINS_ACHIEVEMENT = 5;
export const TOP_RANK_ACHIEVEMENT = 10;

const byTime = (
	a: { seasonNo: number; step: number; fixtureId: number },
	b: { seasonNo: number; step: number; fixtureId: number },
): number =>
	a.seasonNo - b.seasonNo || a.step - b.step || a.fixtureId - b.fixtureId;

/** Results in chronological order (season, step, fixture); equal goals (also after extra time) = draw. */
export function matchOutcomes(rows: ClubMatchRow[]): MatchOutcome[] {
	return [...rows].sort(byTime).map((r) => ({
		seasonNo: r.seasonNo,
		step: r.step,
		fixtureId: r.fixtureId,
		result:
			r.goalsFor > r.goalsAgainst
				? "W"
				: r.goalsFor < r.goalsAgainst
					? "L"
					: "D",
	}));
}

export type Run = { length: number; endSeasonNo: number };

/**
 * Longest unbeaten run (W or D) and longest winning run over outcomes in chronological order
 * (runs may cross seasons), each with the season of its last match. Equal lengths: the earliest
 * run. Null when there is no such match.
 */
export function longestRuns(outcomes: MatchOutcome[]): {
	unbeaten: Run | null;
	wins: Run | null;
} {
	let unbeaten: Run | null = null;
	let wins: Run | null = null;
	let u = 0;
	let w = 0;
	for (const o of outcomes) {
		u = o.result === "L" ? 0 : u + 1;
		w = o.result === "W" ? w + 1 : 0;
		if (u > 0 && (unbeaten === null || u > unbeaten.length)) {
			unbeaten = { length: u, endSeasonNo: o.seasonNo };
		}
		if (w > 0 && (wins === null || w > wins.length)) {
			wins = { length: w, endSeasonNo: o.seasonNo };
		}
	}
	return { unbeaten, wins };
}

/** Largest goal difference wins; tie: more goals scored; then the earliest match. */
export function biggestWin(rows: ClubMatchRow[]): ClubMatchRow | null {
	let best: ClubMatchRow | null = null;
	for (const r of [...rows].sort(byTime)) {
		if (r.goalsFor <= r.goalsAgainst) continue;
		if (best === null) {
			best = r;
			continue;
		}
		const d = r.goalsFor - r.goalsAgainst;
		const bd = best.goalsFor - best.goalsAgainst;
		if (d > bd || (d === bd && r.goalsFor > best.goalsFor)) best = r;
	}
	return best;
}

/** Largest goal difference lost; tie: more goals conceded; then the earliest match. */
export function biggestDefeat(rows: ClubMatchRow[]): ClubMatchRow | null {
	let best: ClubMatchRow | null = null;
	for (const r of [...rows].sort(byTime)) {
		if (r.goalsFor >= r.goalsAgainst) continue;
		if (best === null) {
			best = r;
			continue;
		}
		const d = r.goalsAgainst - r.goalsFor;
		const bd = best.goalsAgainst - best.goalsFor;
		if (d > bd || (d === bd && r.goalsAgainst > best.goalsAgainst)) best = r;
	}
	return best;
}

/**
 * Best win by points: a ledger row with score 1 (a shootout win, 0.75, does not count) against an
 * expected result below 0.5, the largest delta; tie: the earliest. Null when there is none.
 */
export function bestPointsWin(ledger: LedgerRow[]): LedgerRow | null {
	let best: LedgerRow | null = null;
	for (const r of [...ledger].sort(byTime)) {
		if (r.score !== 1 || r.expected >= 0.5) continue;
		if (best === null || r.delta > best.delta) best = r;
	}
	return best;
}

/** Best finished season: the lowest tier number, then the lowest final place; tie: the earliest. */
export function bestLeaguePlace(seasons: SeasonRow[]): SeasonRow | null {
	let best: SeasonRow | null = null;
	for (const s of [...seasons].sort((a, b) => a.seasonNo - b.seasonNo)) {
		if (s.finalPlace === null) continue;
		if (
			best === null ||
			s.tier < best.tier ||
			(s.tier === best.tier && s.finalPlace < (best.finalPlace ?? Infinity))
		) {
			best = s;
		}
	}
	return best;
}

/**
 * Top 5 players: at least 10 rated appearances, by average rating descending, then more
 * appearances, then name ascending.
 */
export function topPlayers(rows: PlayerRow[]): PlayerRow[] {
	return rows
		.filter((p) => p.apps >= TOP_PLAYER_MIN_APPS)
		.sort(
			(a, b) =>
				b.avgTenths - a.avgTenths ||
				b.apps - a.apps ||
				a.name.localeCompare(b.name),
		)
		.slice(0, TOP_PLAYERS);
}

export type AchievementId =
	| "title"
	| "promotion"
	| "playoffPromotion"
	| "leagueCup"
	| "faCup"
	| "copaDelRey"
	| "communityShield"
	| "supercopa"
	| "survival"
	| "unbeaten10"
	| "wins5"
	| "top10"
	| "boardGoal";

export type Achievement = {
	id: AchievementId;
	seasonNo: number;
	/** Competition of the season (title, promotion, playoffPromotion, survival only). */
	leagueApiId?: number;
	competitionName?: string;
	/** Length of the series (unbeaten10, wins5) or the rank (top10). */
	value?: number;
	/** The club that won the cup (the cup achievements only). */
	club?: { clubId: number; name: string };
};

/** A cup won by a club: the cup, the season and the club. */
export type CupWin = {
	cup: CupId;
	seasonNo: number;
	clubId: number;
	name: string;
};

/** The played cup finals won by `clubId`, by season, then by cup id, the highest first. */
export function cupWinsOf(finals: CupFinal[], clubId: number): CupWin[] {
	return finals
		.filter((f) => cupFinalWinner(f) === clubId)
		.map((f) => ({
			cup: f.cup,
			seasonNo: f.seasonNo,
			clubId,
			name: f.home.clubId === clubId ? f.home.name : f.away.name,
		}))
		.sort((a, b) => a.seasonNo - b.seasonNo || b.cup - a.cup);
}

/**
 * The cups won by a coach: the played finals in which he led the winner (his match row of
 * the final's fixture is for the winning club), whichever club he holds now; by season.
 */
export function coachCupWins(
	finals: CupFinal[],
	matches: ClubMatchRow[],
): CupWin[] {
	const sideOf = new Map(matches.map((m) => [m.fixtureId, m.clubId]));
	return finals
		.filter((f) => {
			const winner = cupFinalWinner(f);
			return winner !== null && sideOf.get(f.fixtureId) === winner;
		})
		.flatMap((f) => cupWinsOf([f], cupFinalWinner(f) ?? -1))
		.sort((a, b) => a.seasonNo - b.seasonNo || b.cup - a.cup);
}

/** The achievement of winning each cup. */
const CUP_ACHIEVEMENTS: Readonly<Record<CupId, AchievementId>> = {
	[LEAGUE_CUP_ID]: "leagueCup",
	[FA_CUP_ID]: "faCup",
	[COPA_DEL_REY_ID]: "copaDelRey",
	[COMMUNITY_SHIELD_ID]: "communityShield",
	[SUPERCOPA_ID]: "supercopa",
};

/** Fixed order of ids within a season. */
const ACHIEVEMENT_ORDER: AchievementId[] = [
	"title",
	"promotion",
	"playoffPromotion",
	"leagueCup",
	"faCup",
	"copaDelRey",
	"communityShield",
	"supercopa",
	"survival",
	"boardGoal",
	"unbeaten10",
	"wins5",
	"top10",
];

/**
 * Achievements of a coach, sorted by season, then by the fixed order title, promotion,
 * playoffPromotion, leagueCup, faCup, copaDelRey, communityShield, supercopa, survival, boardGoal,
 * unbeaten10, wins5, top10.
 * - title: final place 1 (pool groups too); promotion / playoffPromotion: the season's move;
 * - leagueCup / faCup / copaDelRey / communityShield / supercopa: every cup won by the coach
 *   (`cupWins`), with the season and the club;
 * - survival: reported in season N+1 when season N had a promotion (either kind), N+1 is evaluated
 *   (outcome not null) and its move is not relegated;
 * - unbeaten10 / wins5: the longest run, if long enough, in the season of its last match (league,
 *   play-off and cup matches alike, by the goals after 90/120 minutes);
 * - top10: best ranking place <= 10, in the season it was reached;
 * - boardGoal: every season with outcome met or exceeded.
 */
export function achievements(input: {
	matches: ClubMatchRow[];
	seasons: SeasonRow[];
	bestRank: number | null;
	bestRankSeason: number | null;
	/** Cups won by the coach; none when missing. */
	cupWins?: CupWin[];
}): Achievement[] {
	const out: Achievement[] = [];
	const seasons = [...input.seasons].sort((a, b) => a.seasonNo - b.seasonNo);
	const bySeason = new Map(seasons.map((s) => [s.seasonNo, s]));
	const comp = (r: SeasonRow) => ({
		seasonNo: r.seasonNo,
		leagueApiId: r.leagueApiId,
		competitionName: r.competitionName,
	});
	for (const s of seasons) {
		if (s.finalPlace === 1) out.push({ id: "title", ...comp(s) });
		if (s.move === "promoted") {
			out.push({ id: "promotion", ...comp(s) });
		}
		if (s.move === "playoff") {
			out.push({ id: "playoffPromotion", ...comp(s) });
		}
		if (s.move === "promoted" || s.move === "playoff") {
			const next = bySeason.get(s.seasonNo + 1);
			if (next && next.outcome !== null && next.move !== "relegated") {
				out.push({ id: "survival", ...comp(next) });
			}
		}
		if (s.outcome === "met" || s.outcome === "exceeded") {
			out.push({ id: "boardGoal", seasonNo: s.seasonNo });
		}
	}
	for (const w of input.cupWins ?? []) {
		out.push({
			id: CUP_ACHIEVEMENTS[w.cup],
			seasonNo: w.seasonNo,
			club: { clubId: w.clubId, name: w.name },
		});
	}
	const { unbeaten, wins } = longestRuns(matchOutcomes(input.matches));
	if (unbeaten && unbeaten.length >= UNBEATEN_ACHIEVEMENT) {
		out.push({
			id: "unbeaten10",
			seasonNo: unbeaten.endSeasonNo,
			value: unbeaten.length,
		});
	}
	if (wins && wins.length >= WINS_ACHIEVEMENT) {
		out.push({ id: "wins5", seasonNo: wins.endSeasonNo, value: wins.length });
	}
	if (
		input.bestRank !== null &&
		input.bestRankSeason !== null &&
		input.bestRank <= TOP_RANK_ACHIEVEMENT
	) {
		out.push({
			id: "top10",
			seasonNo: input.bestRankSeason,
			value: input.bestRank,
		});
	}
	return out.sort(
		(a, b) =>
			a.seasonNo - b.seasonNo ||
			ACHIEVEMENT_ORDER.indexOf(a.id) - ACHIEVEMENT_ORDER.indexOf(b.id),
	);
}

/** The coach, his current club and its league in the current season, as one query reads them. */
export type CoachRow = {
	coachId: number;
	/** Empty for a seat without a coach name (the UI shows a placeholder). */
	name: string;
	isHuman: boolean;
	nationality: string | null;
	/** ISO date (`yyyy-mm-dd`) or null. */
	birthDate: string | null;
	/** Current club; null (with its name, code and logo) for an unemployed coach. */
	clubId: number | null;
	clubName: string | null;
	clubCode: string | null;
	clubLogoUrl: string | null;
	points: number;
	rank: number | null;
	prevRank: number | null;
	bestRank: number | null;
	bestRankSeason: number | null;
	/** The game's current season. */
	seasonNo: number;
	/** The game has its start points. */
	seeded: boolean;
	/** The club's league competition of the current season; null when it plays in none. */
	league: ClubLeague | null;
};

export type CoachDashboard = {
	status: {
		coachId: number;
		name: string;
		isHuman: boolean;
		nationality: string | null;
		/** Full years in the current season; null without a birth date. */
		age: number | null;
		/** The current club; null for an unemployed coach. */
		club: {
			id: number;
			name: string;
			code: string | null;
			logoUrl: string | null;
		} | null;
		seasonNo: number;
		league: CoachRow["league"];
		/** Place and form in the current league table; null without a league. */
		table: TableStanding | null;
		points: number;
		rank: number | null;
		/** Places gained since before the last step write (negative = lost). */
		rankChange: number;
		/** Rating shift of his team (coachRatingOffset), unrounded. */
		coachEffect: number;
		/** Board objective of the current season; null without one. */
		goal: GoalView | null;
	};
	ranking: {
		points: number;
		rank: number | null;
		bestRank: number | null;
		bestRankSeason: number | null;
	};
	/** The coach's matches with a result in the game (any club he led; league, play-offs, cup). */
	matchCount: number;
	biggestWin: ClubMatchRow | null;
	biggestDefeat: ClubMatchRow | null;
	bestPointsWin: LedgerRow | null;
	topPlayers: PlayerRow[];
	bestLeaguePlace: SeasonRow | null;
	achievements: Achievement[];
	seasons: SeasonRow[];
	/** Career spells at clubs in order (club, seasons, how it ended); the open one is current. */
	spells: CoachSpell[];
	/** The coach's cup upset wins (best first, at most 5) and his furthest run per cup. */
	cupRecords: { upsets: CupUpset[]; runs: CupRun[] };
};

export type DashboardRows = {
	coach: CoachRow;
	table: TableStanding | null;
	goal: GoalView | null;
	matches: ClubMatchRow[];
	ledger: LedgerRow[];
	seasons: SeasonRow[];
	players: PlayerRow[];
	/** Cup finals of the game (every season); missing = none. */
	cupFinals?: CupFinal[];
	/** Spells of the coach (game_coach_spell); missing = none. */
	spells?: SpellRow[];
	/** Played cup ties of the game (every season); missing = none. */
	cupTies?: CupTie[];
};

/** Puts the rows of one coach together into the dashboard (pure). */
export function assembleCoachDashboard(rows: DashboardRows): CoachDashboard {
	const { coach } = rows;
	const seasons = [...rows.seasons].sort((a, b) => a.seasonNo - b.seasonNo);
	return {
		status: {
			coachId: coach.coachId,
			name: coach.name,
			isHuman: coach.isHuman,
			nationality: coach.nationality,
			age: ageAt(coach.birthDate, seasonYearOf(coach.seasonNo)),
			club:
				coach.clubId === null
					? null
					: {
							id: coach.clubId,
							name: coach.clubName ?? "",
							code: coach.clubCode,
							logoUrl: coach.clubLogoUrl,
						},
			seasonNo: coach.seasonNo,
			league: coach.league,
			table: rows.table,
			points: coach.points,
			rank: coach.rank,
			rankChange:
				coach.rank === null || coach.prevRank === null
					? 0
					: coach.prevRank - coach.rank,
			coachEffect: coachEffectOf({
				points: coach.points,
				tier: coach.league?.tier ?? POOL_TIER,
				seeded: coach.seeded,
			}),
			goal: rows.goal,
		},
		ranking: {
			points: coach.points,
			rank: coach.rank,
			bestRank: coach.bestRank,
			bestRankSeason: coach.bestRankSeason,
		},
		matchCount: rows.matches.length,
		biggestWin: biggestWin(rows.matches),
		biggestDefeat: biggestDefeat(rows.matches),
		bestPointsWin: bestPointsWin(rows.ledger),
		topPlayers: topPlayers(rows.players),
		bestLeaguePlace: bestLeaguePlace(seasons),
		achievements: achievements({
			matches: rows.matches,
			seasons,
			bestRank: coach.bestRank,
			bestRankSeason: coach.bestRankSeason,
			cupWins: coachCupWins(rows.cupFinals ?? [], rows.matches),
		}),
		seasons,
		spells: coachSpells(rows.spells ?? []),
		cupRecords: coachCupRecords(rows.cupTies ?? [], coach.coachId),
	};
}

/**
 * The coach with his current club (null when unemployed: left join) and its current league; null
 * when he is not in the game.
 */
async function loadCoachRow(
	db: Db,
	gameId: number,
	coachId: number,
): Promise<CoachRow | null> {
	const [r] = await db.execute<{
		coach_id: number;
		name: string;
		is_human: boolean;
		nationality: string | null;
		birth_date: string | null;
		club_id: number | null;
		club_name: string | null;
		code: string | null;
		logo_url: string | null;
		points: number;
		rank: number | null;
		prev_rank: number | null;
		best_rank: number | null;
		best_rank_season: number | null;
		season_no: number;
		seeded: boolean;
	}>(
		sql`select h.id as coach_id, h.name, h.is_human, h.nationality,
				h.birth_date::text as birth_date, h.club_id, c.name as club_name, c.code,
				c.logo_url, h.points, h.rank, h.prev_rank, h.best_rank, h.best_rank_season,
				g.season_no, g.ranking_seeded_at is not null as seeded
			from dugout_game g
			join dugout_game_coach h on h.game_id = g.id
			left join dugout_club c on c.id = h.club_id
			where g.id = ${gameId} and h.id = ${coachId}`,
	);
	if (!r) return null;
	return {
		coachId: r.coach_id,
		name: r.name,
		isHuman: r.is_human,
		nationality: r.nationality,
		birthDate: r.birth_date,
		clubId: r.club_id,
		clubName: r.club_name,
		clubCode: r.code,
		clubLogoUrl: r.logo_url,
		points: Number(r.points),
		rank: r.rank,
		prevRank: r.prev_rank,
		bestRank: r.best_rank,
		bestRankSeason: r.best_rank_season,
		seasonNo: r.season_no,
		seeded: r.seeded,
		league:
			r.club_id === null
				? null
				: await loadClubLeague(db, gameId, r.club_id, r.season_no),
	};
}

/**
 * Players with at least TOP_PLAYER_MIN_APPS rated appearances in the coach's matches (all seasons,
 * every club he led: the player's match row of the club of the coach's ledger row).
 */
async function loadPlayers(
	db: Db,
	gameId: number,
	coachId: number,
): Promise<PlayerRow[]> {
	const rows = await db.execute<{
		player_id: number;
		name: string;
		apps: number;
		avg_tenths: number;
		goals: number;
		assists: number;
	}>(
		sql`select pm.player_id, p.name, count(*)::int as apps, avg(pm.rating)::float8 as avg_tenths,
				sum(coalesce(pm.goals, 0))::int as goals, sum(coalesce(pm.assists, 0))::int as assists
			from dugout_game_coach_match m
			join dugout_game_player_match pm on pm.game_id = m.game_id
				and pm.season_no = m.season_no and pm.fixture_id = m.fixture_id
				and pm.club_id = m.club_id
			join dugout_player p on p.id = pm.player_id
			where m.game_id = ${gameId} and m.coach_id = ${coachId} and pm.rating is not null
			group by pm.player_id, p.name
			having count(*) >= ${TOP_PLAYER_MIN_APPS}`,
	);
	return rows.map((r) => ({
		playerId: r.player_id,
		name: r.name,
		apps: r.apps,
		avgTenths: Number(r.avg_tenths),
		goals: r.goals,
		assists: r.assists,
	}));
}

/** The dashboard of a coach of the game; null when the coach is not in that game. */
export async function loadCoachDashboard(
	db: Db,
	gameId: number,
	coachId: number,
): Promise<CoachDashboard | null> {
	const coach = await loadCoachRow(db, gameId, coachId);
	if (!coach) return null;
	const [
		table,
		goal,
		{ matches, ledger },
		seasons,
		players,
		cupFinals,
		spells,
		cupTies,
	] = await Promise.all([
		coach.clubId === null
			? null
			: loadTableStanding(db, gameId, {
					clubId: coach.clubId,
					seasonNo: coach.seasonNo,
					league: coach.league,
				}),
		// an unemployed coach holds no goal (a row he left is never evaluated)
		coach.clubId === null
			? null
			: loadPlayerGoal(db, gameId, coach.seasonNo, coach.coachId),
		loadMatches(db, gameId, { coachId: coach.coachId }),
		loadSeasons(db, gameId, { coachId: coach.coachId }),
		loadPlayers(db, gameId, coach.coachId),
		loadCupFinals(db, gameId),
		loadCoachSpells(db, gameId, coach.coachId),
		loadCupTies(db, gameId),
	]);
	return assembleCoachDashboard({
		coach,
		table,
		goal,
		matches,
		ledger,
		seasons,
		players,
		cupFinals,
		spells,
		cupTies,
	});
}
