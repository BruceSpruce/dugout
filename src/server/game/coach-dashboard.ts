// Coach dashboard model: pure functions on rows in memory, no DB (the loader comes later). The
// definitions are those of context/changes/coach-dashboard/plan.md.

import type { GoalOutcome } from "~/engine/board-goal";
import type { ClubMove } from "~/engine/season-transition";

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
	for (const s of seasons) {
		if (s.finalPlace === 1) out.push({ id: "title", seasonNo: s.seasonNo });
		if (s.move === "promoted") {
			out.push({ id: "promotion", seasonNo: s.seasonNo });
		}
		if (s.move === "playoff") {
			out.push({ id: "playoffPromotion", seasonNo: s.seasonNo });
		}
		if (s.move === "promoted" || s.move === "playoff") {
			const next = bySeason.get(s.seasonNo + 1);
			if (next && next.outcome !== null && next.move !== "relegated") {
				out.push({ id: "survival", seasonNo: next.seasonNo });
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
