// The cup draw window: the balls of a drawn round in the order they come out, and the pots they
// come from. Pure, no React.

import { findCareerLeague } from "~/engine/career-leagues";
import { CUP_RULES } from "~/engine/cups";
import type { CupId } from "~/engine/world-calendar";

/** One ball every 0.7 s in the draw to the end, at most ~6 s in all. */
export const BALL_MS = 700;
const DRAW_ALL_MS = 6000;
const MIN_BALL_MS = 60;

/** Milliseconds per ball of "draw to the end" started with `remaining` balls left. */
export function ballInterval(remaining: number): number {
	if (remaining <= 0) return BALL_MS;
	return Math.max(
		MIN_BALL_MS,
		Math.min(BALL_MS, Math.floor(DRAW_ALL_MS / remaining)),
	);
}

/** Tier of a league id of the career (1-4, the pool groups 5); 9 for an unknown league. */
export function tierOfLeague(leagueApiId: number | null): number {
	if (leagueApiId === null) return 9;
	return findCareerLeague(leagueApiId)?.tier ?? 9;
}

/** A drawn pair as the draw window gets it. */
export type DrawMatch = {
	homeClubId: number;
	awayClubId: number;
	home: string;
	away: string;
	homeLeagueApiId: number | null;
	awayLeagueApiId: number | null;
};

export type DrawBall = {
	clubId: number;
	name: string;
	leagueApiId: number | null;
	/** Index of the pot: 0 (seeded, or the only pot), 1 (unseeded). */
	pot: 0 | 1;
};

/** Whether round `round` of `cup` is drawn from a seeded and an unseeded pot. */
export const isSeededRound = (cup: CupId, round: number): boolean =>
	CUP_RULES[cup].isSeeded(round);

/**
 * Whether round `round` of `cup` has a draw: a second leg repeats the pairs of the first one, those of
 * a super cup follow from the season before.
 */
export const isDrawnRound = (cup: CupId, round: number): boolean =>
	CUP_RULES[cup].isDrawn(round);

/** The `round.cup` text of an announced round without its pairs: they wait for a draw, or only to be known. */
export const pendingPairsKey = (
	cup: CupId,
	round: number,
): "upcomingDrawPending" | "upcomingPairsPending" =>
	isDrawnRound(cup, round) ? "upcomingDrawPending" : "upcomingPairsPending";

/**
 * The balls of a drawn round in draw order: per pair the home club, then the away club (the first
 * club drawn plays at home). In a seeded round the club of the higher league of a pair is in the
 * seeded pot (a pair of one league: the home club, the pot sizes stay equal).
 */
export function drawBalls(
	matches: readonly DrawMatch[],
	seeded: boolean,
): DrawBall[] {
	return matches.flatMap((m) => {
		const homeTier = tierOfLeague(m.homeLeagueApiId);
		const awayTier = tierOfLeague(m.awayLeagueApiId);
		const homeSeeded = !seeded || homeTier <= awayTier;
		const home: DrawBall = {
			clubId: m.homeClubId,
			name: m.home,
			leagueApiId: m.homeLeagueApiId,
			pot: homeSeeded ? 0 : 1,
		};
		const away: DrawBall = {
			clubId: m.awayClubId,
			name: m.away,
			leagueApiId: m.awayLeagueApiId,
			pot: seeded && homeSeeded ? 1 : 0,
		};
		return [home, away];
	});
}

/**
 * The clubs still in pot `pot` after `drawn` balls, by tier and name (a drawn club leaves its
 * pot).
 */
export function potContents(
	balls: readonly DrawBall[],
	drawn: number,
	pot: 0 | 1,
): DrawBall[] {
	return balls
		.slice(Math.max(0, drawn))
		.filter((b) => b.pot === pot)
		.sort(
			(a, b) =>
				tierOfLeague(a.leagueApiId) - tierOfLeague(b.leagueApiId) ||
				a.name.localeCompare(b.name),
		);
}
