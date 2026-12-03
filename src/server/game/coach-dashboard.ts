// Coach dashboard model: pure functions on rows in memory (no DB), `assembleCoachDashboard` that
// puts them together, and at the end the loader `loadCoachDashboard` (thin SQL, a few queries).
// The definitions are those of context/changes/coach-dashboard/plan.md.

import { sql } from "drizzle-orm";

import type { GoalOutcome } from "~/engine/board-goal";
import type { ClubMove } from "~/engine/season-transition";
import type { Db } from "~/import/api-football/load";
import { type GoalView, loadPlayerGoal } from "./coach-goals";
import { loadFixtures, loadLeagueResults } from "./load-round-screen";
import { coachEffectOf } from "./ranking";
import {
	buildStandings,
	type FormMatch,
	type FormResult,
	type StandingRow,
} from "./standings";
import { POOL_TIER } from "./world";

/** A match of the coach's club with a result in the game (league or play-off). */
export type ClubMatchRow = {
	seasonNo: number;
	/** World step of the match (game_coach_match.step). */
	step: number;
	fixtureId: number;
	/** Goals after 90/120 minutes; a shootout does not change them. */
	goalsFor: number;
	goalsAgainst: number;
	opponentClubId: number;
	opponentName: string;
	stage: "league" | "playoff";
};

/** A row of the coach points ledger with the opponent of the fixture. */
export type LedgerRow = {
	seasonNo: number;
	step: number;
	fixtureId: number;
	/** Expected result of the coach, 0..1. */
	expected: number;
	/** 1 / 0.5 / 0; after a shootout 0.75 / 0.25. */
	score: number;
	delta: number;
	opponentClubId: number;
	opponentName: string;
};

/** A season of the coach (game_coach_season) with the tier of his league. */
export type SeasonRow = {
	seasonNo: number;
	leagueApiId: number;
	/** 1 = top flight; pool groups carry POOL_TIER. */
	tier: number;
	competitionName: string;
	/** Null until the season is finished. */
	finalPlace: number | null;
	/** Null until evaluated. */
	outcome: GoalOutcome | null;
	/** Null = stayed. */
	move: ClubMove["kind"] | null;
	goal: string;
};

/** A player of the coach's club: rated appearances, average rating in tenths, goals, assists. */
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
};

/** Fixed order of ids within a season. */
const ACHIEVEMENT_ORDER: AchievementId[] = [
	"title",
	"promotion",
	"playoffPromotion",
	"survival",
	"boardGoal",
	"unbeaten10",
	"wins5",
	"top10",
];

/**
 * Achievements of a coach, sorted by season, then by the fixed order title, promotion,
 * playoffPromotion, survival, boardGoal, unbeaten10, wins5, top10.
 * - title: final place 1 (pool groups too); promotion / playoffPromotion: the season's move;
 * - survival: reported in season N+1 when season N had a promotion (either kind), N+1 is evaluated
 *   (outcome not null) and its move is not relegated;
 * - unbeaten10 / wins5: the longest run, if long enough, in the season of its last match;
 * - top10: best ranking place <= 10, in the season it was reached;
 * - boardGoal: every season with outcome met or exceeded.
 */
export function achievements(input: {
	matches: ClubMatchRow[];
	seasons: SeasonRow[];
	bestRank: number | null;
	bestRankSeason: number | null;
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

/** The coach's club in the table of his current league (what FormStrip needs, mirrors the round screen). */
export type TableStanding = {
	position: number;
	/** Clubs in the league. */
	clubs: number;
	form: FormResult[];
	formMatches: FormMatch[];
	next: boolean;
	nextMatch: StandingRow["nextMatch"];
};

/** The seat, its club and its league in the current season, as one query reads them. */
export type CoachRow = {
	coachId: number;
	/** Empty for a seat without a coach name (the UI shows a placeholder). */
	name: string;
	isHuman: boolean;
	clubId: number;
	clubName: string;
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
	league: {
		competitionSeasonId: number;
		name: string;
		leagueApiId: number;
		/** 1 = top flight, POOL_TIER = pool group. */
		tier: number;
	} | null;
};

export type CoachDashboard = {
	status: {
		coachId: number;
		name: string;
		isHuman: boolean;
		club: {
			id: number;
			name: string;
			code: string | null;
			logoUrl: string | null;
		};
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
	/** Matches of the club with a result in the game (league and play-offs, all seasons). */
	matchCount: number;
	biggestWin: ClubMatchRow | null;
	biggestDefeat: ClubMatchRow | null;
	bestPointsWin: LedgerRow | null;
	topPlayers: PlayerRow[];
	bestLeaguePlace: SeasonRow | null;
	achievements: Achievement[];
	seasons: SeasonRow[];
};

export type DashboardRows = {
	coach: CoachRow;
	table: TableStanding | null;
	goal: GoalView | null;
	matches: ClubMatchRow[];
	ledger: LedgerRow[];
	seasons: SeasonRow[];
	players: PlayerRow[];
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
			club: {
				id: coach.clubId,
				name: coach.clubName,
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
		}),
		seasons,
	};
}

/** The coach's seat with his club and current league; null when he is not in the game. */
async function loadCoachRow(
	db: Db,
	gameId: number,
	coachId: number,
): Promise<CoachRow | null> {
	const [r] = await db.execute<{
		coach_id: number;
		name: string;
		is_human: boolean;
		club_id: number;
		club_name: string;
		code: string | null;
		logo_url: string | null;
		points: number;
		rank: number | null;
		prev_rank: number | null;
		best_rank: number | null;
		best_rank_season: number | null;
		season_no: number;
		seeded: boolean;
		competition_season_id: number | null;
		league_name: string | null;
		league_api_id: number | null;
		tier: number | null;
	}>(
		sql`select h.id as coach_id, h.name, h.is_human, h.club_id, c.name as club_name, c.code,
				c.logo_url, h.points, h.rank, h.prev_rank, h.best_rank, h.best_rank_season,
				g.season_no, g.ranking_seeded_at is not null as seeded,
				l.competition_season_id, l.name as league_name, l.league_api_id, l.tier
			from dugout_game g
			join dugout_game_coach h on h.game_id = g.id
			join dugout_club c on c.id = h.club_id
			left join lateral (
				select gc.competition_season_id, gc.tier, cs.name, cs.league_api_id
				from dugout_game_competition gc
				join dugout_competition_season cs on cs.id = gc.competition_season_id
				where gc.game_id = g.id and gc.season_no = g.season_no and gc.stage = 'league'
					and exists (
						select 1 from dugout_fixture f
						where f.competition_season_id = gc.competition_season_id
							and (f.home_club_id = h.club_id or f.away_club_id = h.club_id)
					)
				order by gc.tier, gc.competition_season_id limit 1
			) l on true
			where g.id = ${gameId} and h.id = ${coachId}`,
	);
	if (!r) return null;
	return {
		coachId: r.coach_id,
		name: r.name,
		isHuman: r.is_human,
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
			r.competition_season_id === null ||
			r.league_name === null ||
			r.league_api_id === null
				? null
				: {
						competitionSeasonId: r.competition_season_id,
						name: r.league_name,
						leagueApiId: r.league_api_id,
						tier: r.tier ?? POOL_TIER,
					},
	};
}

/** The club's place and form in the current table of its league (goals are not needed here). */
async function loadTableStanding(
	db: Db,
	gameId: number,
	coach: CoachRow,
): Promise<TableStanding | null> {
	if (!coach.league) return null;
	const csId = coach.league.competitionSeasonId;
	const [clubRows, { fixtures }, results] = await Promise.all([
		db.execute<{
			club_id: number;
			name: string;
			code: string | null;
			logo_url: string | null;
		}>(
			sql`select c.id as club_id, c.name, c.code, c.logo_url
				from dugout_club c
				where c.id in (
					select home_club_id from dugout_fixture where competition_season_id = ${csId}
					union
					select away_club_id from dugout_fixture where competition_season_id = ${csId}
				)`,
		),
		loadFixtures(db, csId),
		loadLeagueResults(db, gameId, coach.seasonNo, csId),
	]);
	const played = new Set(results.map((r) => r.fixtureId));
	const standings = buildStandings({
		clubs: clubRows.map((c) => ({
			clubId: c.club_id,
			name: c.name,
			code: c.code,
			logoUrl: c.logo_url,
		})),
		fixtures,
		results,
		goals: [],
		nextFixtures: fixtures
			.filter((f) => !played.has(f.fixtureId))
			.sort(
				(a, b) =>
					a.round - b.round || a.kickoffAt.getTime() - b.kickoffAt.getTime(),
			),
	});
	const row = standings.table.all.find((x) => x.clubId === coach.clubId);
	return row
		? {
				position: row.position,
				clubs: standings.table.all.length,
				form: row.form,
				formMatches: row.formMatches,
				next: row.next,
				nextMatch: row.nextMatch,
			}
		: null;
}

/**
 * The matches of the coach's club with a result in the game (league and play-offs, every season)
 * and the coach's ledger rows of the same matches, in one query. Scores are the game's results
 * (not the fixtures' real-world goals); the step comes only from the coach's ledger.
 */
async function loadMatches(
	db: Db,
	gameId: number,
	coach: CoachRow,
): Promise<{ matches: ClubMatchRow[]; ledger: LedgerRow[] }> {
	const rows = await db.execute<{
		season_no: number;
		step: number;
		fixture_id: number;
		goals_for: number;
		goals_against: number;
		opponent_id: number;
		opponent_name: string;
		stage: "league" | "playoff";
		expected: number;
		score: number;
		delta: number;
	}>(
		sql`select r.season_no, m.step, f.id as fixture_id,
				case when f.home_club_id = ${coach.clubId} then r.home_goals else r.away_goals end
					as goals_for,
				case when f.home_club_id = ${coach.clubId} then r.away_goals else r.home_goals end
					as goals_against,
				o.id as opponent_id, o.name as opponent_name, gc.stage,
				m.expected, m.score, m.delta
			from dugout_game_competition gc
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
				and (f.home_club_id = ${coach.clubId} or f.away_club_id = ${coach.clubId})
			join dugout_game_result r on r.game_id = gc.game_id and r.season_no = gc.season_no
				and r.fixture_id = f.id
			join dugout_game_coach_match m on m.game_id = r.game_id and m.season_no = r.season_no
				and m.fixture_id = r.fixture_id and m.coach_id = ${coach.coachId}
			join dugout_club o
				on o.id = case when f.home_club_id = ${coach.clubId} then f.away_club_id else f.home_club_id end
			where gc.game_id = ${gameId}`,
	);
	return {
		matches: rows.map((r) => ({
			seasonNo: r.season_no,
			step: r.step,
			fixtureId: r.fixture_id,
			goalsFor: r.goals_for,
			goalsAgainst: r.goals_against,
			opponentClubId: r.opponent_id,
			opponentName: r.opponent_name,
			stage: r.stage,
		})),
		ledger: rows.map((r) => ({
			seasonNo: r.season_no,
			step: r.step,
			fixtureId: r.fixture_id,
			expected: Number(r.expected),
			score: Number(r.score),
			delta: Number(r.delta),
			opponentClubId: r.opponent_id,
			opponentName: r.opponent_name,
		})),
	};
}

/** The coach's seasons with the game's league competition (name, tier) of each. */
async function loadSeasons(
	db: Db,
	gameId: number,
	coachId: number,
): Promise<SeasonRow[]> {
	const rows = await db.execute<{
		season_no: number;
		league_api_id: number;
		tier: number;
		name: string;
		final_place: number | null;
		outcome: GoalOutcome | null;
		move: ClubMove["kind"] | null;
		goal: string;
	}>(
		sql`select s.season_no, s.league_api_id, gc.tier, cs.name, s.final_place, s.outcome, s.move,
				s.goal
			from dugout_game_coach_season s
			join dugout_game_competition gc
				on gc.game_id = s.game_id and gc.season_no = s.season_no and gc.stage = 'league'
			join dugout_competition_season cs
				on cs.id = gc.competition_season_id and cs.league_api_id = s.league_api_id
			where s.game_id = ${gameId} and s.coach_id = ${coachId}
			order by s.season_no`,
	);
	return rows.map((r) => ({
		seasonNo: r.season_no,
		leagueApiId: r.league_api_id,
		tier: r.tier,
		competitionName: r.name,
		finalPlace: r.final_place,
		outcome: r.outcome,
		move: r.move,
		goal: r.goal,
	}));
}

/** Players of the club with at least TOP_PLAYER_MIN_APPS rated appearances (all seasons). */
async function loadPlayers(
	db: Db,
	gameId: number,
	clubId: number,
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
			from dugout_game_player_match pm
			join dugout_player p on p.id = pm.player_id
			where pm.game_id = ${gameId} and pm.club_id = ${clubId} and pm.rating is not null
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
	const [table, goal, { matches, ledger }, seasons, players] =
		await Promise.all([
			loadTableStanding(db, gameId, coach),
			loadPlayerGoal(db, gameId, coach.seasonNo, coach.coachId),
			loadMatches(db, gameId, coach),
			loadSeasons(db, gameId, coach.coachId),
			loadPlayers(db, gameId, coach.clubId),
		]);
	return assembleCoachDashboard({
		coach,
		table,
		goal,
		matches,
		ledger,
		seasons,
		players,
	});
}
