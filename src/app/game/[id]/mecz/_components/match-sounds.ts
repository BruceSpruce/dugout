// Pure: which sounds a new match view calls for. No React, no "use client" (server code may import it).

import type { Side } from "~/engine/live-match";
import type { MatchViewEvent, MatchViewKick } from "~/server/game/match-flow";
import { shootoutReveal } from "./shootout";

export type SoundCue = {
	sound: "whistle" | "goal" | "oh";
	volume: number;
	/** whistle: number of blasts in the series. */
	repeat?: number;
};

export type SoundState = {
	fixtureId: number;
	minute: number;
	/** Newest first, as in the match view. */
	events: MatchViewEvent[];
	revealedKicks: MatchViewKick[];
	/** Neutral pitch: nobody is the home crowd. */
	neutral: boolean;
	userSide: Side | null;
};

const GOAL_LOUD = 1;
const GOAL_QUIET = 0.35;
const GOAL_NEUTRAL = 0.7;
const OH_VOLUME = 0.8;

/**
 * The crowd roars for the side that leads after the goal and for the home side; on a neutral pitch
 * a goal that gives no lead is medium, as is one of an unknown side. `score` includes the goal.
 */
export function goalVolume(
	side: Side | null,
	{
		score,
		neutral,
	}: { score: { home: number; away: number }; neutral: boolean },
): number {
	if (side === null) return GOAL_NEUTRAL;
	const other = side === "home" ? "away" : "home";
	if (score[side] > score[other]) return GOAL_LOUD;
	if (neutral) return GOAL_NEUTRAL;
	return side === "home" ? GOAL_LOUD : GOAL_QUIET;
}

/** Gap between blasts of one whistle series. */
export const WHISTLE_GAP_MS = 700;
/** Quiet time after a series of 2+ blasts (half-time, full-time) before the next whistle. */
export const SERIES_PAUSE_MS = 2000;

/**
 * When to play the blasts of a new series so it does not overlap the previous one.
 * `delays` are ms from `now`; `freeAt` (same time scale as `now`) is when the next series may start.
 */
export function whistleSchedule(
	now: number,
	freeAt: number,
	repeat: number,
): { delays: number[]; freeAt: number } {
	const count = Math.max(1, repeat);
	const start = Math.max(now, freeAt);
	const delays: number[] = [];
	for (let i = 0; i < count; i++) {
		delays.push(start - now + i * WHISTLE_GAP_MS);
	}
	const last = start + (count - 1) * WHISTLE_GAP_MS;
	return {
		delays,
		freeAt: last + (count >= 2 ? SERIES_PAUSE_MS : WHISTLE_GAP_MS),
	};
}

/** Minute thresholds crossed by a view jump: start, second half, extra time halves. */
const THRESHOLDS = [0, 45, 90, 105] as const;

export function matchSoundCues(
	prev: SoundState | null,
	next: SoundState,
): SoundCue[] {
	if (prev === null || prev.fixtureId !== next.fixtureId) return [];

	let whistle = 0;
	let goal: number | null = null;
	let oh: number | null = null;
	const whistleSeries = (n: number) => {
		whistle = Math.max(whistle, n);
	};
	const goalCue = (volume: number) => {
		goal = Math.max(goal ?? 0, volume);
	};
	// The crowd cheers a penalty the user's opponent wastes and groans at any other.
	const missedPenaltyCue = (side: Side | null) => {
		if (side !== null && next.userSide !== null && side !== next.userSide) {
			goalCue(GOAL_QUIET);
		} else oh = OH_VOLUME;
	};

	for (const p of THRESHOLDS) {
		if (prev.minute <= p && next.minute > p) whistleSeries(1);
	}

	// Inserts at a minute <= prev.minute (silent subs/tactics) are not new.
	// Oldest first and from the start: the score after a goal decides its volume.
	const score = { home: 0, away: 0 };
	for (const e of [...next.events].reverse()) {
		if (e.kind === "goal" && e.side !== null) score[e.side]++;
		if (e.minute <= prev.minute) continue;
		switch (e.kind) {
			case "goal":
				goalCue(goalVolume(e.side, { score, neutral: next.neutral }));
				if (e.penalty) whistleSeries(1);
				break;
			case "shot":
				if (e.penalty) {
					whistleSeries(1);
					missedPenaltyCue(e.side);
				}
				break;
			case "yellow":
			case "second-yellow":
			case "red":
			case "injury":
				whistleSeries(1);
				break;
			case "half-time":
			case "extraTimeStart":
			case "extraTimeHalf":
				whistleSeries(2);
				break;
			case "full-time":
			case "extraTimeEnd":
				whistleSeries(3);
				break;
			default:
				// error, sub, tactic, penalty (shootout kick, see revealedKicks), shootoutEnd, tieDecided
				break;
		}
	}

	for (let i = prev.revealedKicks.length; i < next.revealedKicks.length; i++) {
		const kick = next.revealedKicks[i];
		if (!kick) continue;
		whistleSeries(1);
		if (!kick.scored) {
			missedPenaltyCue(kick.side);
			continue;
		}
		const { score } = shootoutReveal(next.revealedKicks, i + 1);
		goalCue(goalVolume(kick.side, { score, neutral: next.neutral }));
	}

	const cues: SoundCue[] = [];
	if (whistle > 0) cues.push({ sound: "whistle", volume: 1, repeat: whistle });
	if (goal !== null) cues.push({ sound: "goal", volume: goal });
	else if (oh !== null) cues.push({ sound: "oh", volume: oh });
	return cues;
}
