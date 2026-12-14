// Pure: which sounds a new match view calls for. No React, no "use client" (server code may import it).

import type { Side } from "~/engine/live-match";
import type { MatchViewEvent, MatchViewKick } from "~/server/game/match-flow";

export type SoundCue = {
	sound: "whistle" | "goal" | "oh";
	volume: number;
	/** whistle: number of blasts in the series. */
	repeat?: number;
};

export type SoundState = {
	fixtureId: number;
	minute: number;
	userSide: Side | null;
	/** Newest first, as in the match view. */
	events: MatchViewEvent[];
	revealedKicks: MatchViewKick[];
};

const GOAL_OWN = 1;
const GOAL_RIVAL = 0.35;
const GOAL_NEUTRAL = 0.7;
const OH_VOLUME = 0.8;

function goalVolume(userSide: Side | null, side: Side | null): number {
	if (userSide === null || side === null) return GOAL_NEUTRAL;
	return side === userSide ? GOAL_OWN : GOAL_RIVAL;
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
	const ohCue = () => {
		oh = OH_VOLUME;
	};

	for (const p of THRESHOLDS) {
		if (prev.minute <= p && next.minute > p) whistleSeries(1);
	}

	// Inserts at a minute <= prev.minute (silent subs/tactics) are not new.
	for (const e of next.events.filter((e) => e.minute > prev.minute)) {
		switch (e.kind) {
			case "goal":
				goalCue(goalVolume(next.userSide, e.side));
				if (e.penalty) whistleSeries(1);
				break;
			case "shot":
				if (e.penalty) {
					whistleSeries(1);
					ohCue();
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
				// error, sub, tactic, penalty (shootout kick, see revealedKicks), shootoutEnd
				break;
		}
	}

	for (const kick of next.revealedKicks.slice(prev.revealedKicks.length)) {
		whistleSeries(1);
		if (kick.scored) goalCue(goalVolume(next.userSide, kick.side));
		else ohCue();
	}

	const cues: SoundCue[] = [];
	if (whistle > 0) cues.push({ sound: "whistle", volume: 1, repeat: whistle });
	if (goal !== null) cues.push({ sound: "goal", volume: goal });
	else if (oh !== null) cues.push({ sound: "oh", volume: oh });
	return cues;
}
