// Ordering and hints for the substitution and lineup lists. Pure: no database, no framework.

import type { Position } from "~/engine/attributes";
import { fitnessShare, yellowBan } from "~/engine/player-state";
import {
	OUT_OF_POSITION_FACTOR,
	ROLE_POSITION,
	type Role,
} from "~/engine/tactics";

/** A player on the pitch as the "off" list sees him. */
export type OffCandidate = {
	playerId: number;
	/** Live fitness 0-100. */
	fitness: number;
	/** Rating so far; null = not rated yet (below 10 minutes). */
	rating: number | null;
	/** Dismissed (straight red or second yellow): cannot be taken off, he has left already. */
	sentOff?: boolean;
	/** Came on from the bench in this match: not suggested to be taken off (an injured player is not on the pitch, he is listed first by offList). */
	cameOn?: boolean;
};

const byFitness = (a: OffCandidate, b: OffCandidate) =>
	a.fitness - b.fitness || a.playerId - b.playerId;

const eligible = <T extends OffCandidate>(slots: T[]): T[] =>
	slots.filter((s) => !s.sentOff);

/** Players who can come off, the most tired first (ties by playerId); a sent-off player is never listed. */
export function offOptions<T extends OffCandidate>(slots: T[]): T[] {
	return eligible(slots).sort(byFitness);
}

/**
 * Up to two distinct players to take off: the lowest rating (players without a rating are skipped)
 * and the lowest fitness. The same player is never listed twice: when both pick him, the next
 * most tired one fills the second place. Order: lowest rating first.
 */
export function offSuggestions<T extends OffCandidate>(slots: T[]): T[] {
	// Injured players are never in a slot (they are the vacancies offList puts first), so a
	// substitute on the pitch is skipped outright; the full list is unchanged.
	const list = eligible(slots).filter((s) => !s.cameOn);
	const lowRating = list
		.filter((s) => s.rating !== null)
		.sort(
			(a, b) =>
				(a.rating as number) - (b.rating as number) || a.playerId - b.playerId,
		)[0];
	const tired = [...list].sort(byFitness);
	const lowFitness = tired.find((s) => s.playerId !== lowRating?.playerId);
	return [lowRating, lowFitness].filter((s): s is T => s !== undefined);
}

/** One line of the "off" list: an injured player of the user's club (already off the pitch) or a player on it. */
export type OffEntry<T extends OffCandidate> =
	| { kind: "injured"; playerId: number }
	| { kind: "player"; candidate: T };

/**
 * The "off" list with the injured (vacancies) first, in the order given, in both the suggestions
 * and the full list; the players on the pitch follow as offSuggestions / offOptions order them.
 */
export function offList<T extends OffCandidate>(
	slots: T[],
	injured: number[],
): { suggestions: OffEntry<T>[]; all: OffEntry<T>[] } {
	const head = injured.map(
		(playerId): OffEntry<T> => ({
			kind: "injured",
			playerId,
		}),
	);
	const players = (list: T[]): OffEntry<T>[] =>
		list.map((candidate) => ({ kind: "player", candidate }));
	return {
		suggestions: [...head, ...players(offSuggestions(slots))],
		all: [...head, ...players(offOptions(slots))],
	};
}

/** A candidate for a slot (bench player or squad member). */
export type SlotCandidate = {
	playerId: number;
	position: Position;
	/** Strength for the slot before the position factor: overall with fitness and form applied. */
	overall: number;
	/** Fitness 0-100; given = shown in the expected % (a bench player's overall is kickoff-effective, so it is not applied twice to the strength). */
	fitness?: number;
};

export type SlotOption<T extends SlotCandidate> = {
	player: T;
	/** The player's position is the slot's position. */
	inPosition: boolean;
	/** 1 in position, OUT_OF_POSITION_FACTOR outside. */
	factor: number;
	/** overall x factor: the order key (fitness is already in overall). */
	strength: number;
	/** Expected ability in the slot, % : position factor x fitness share (fitness missing = 100). */
	expectedPct: number;
};

/** Players of the role's position first, then the rest; each group by strength descending (ties by playerId). */
export function slotOptions<T extends SlotCandidate>(
	squad: T[],
	role: Role,
): SlotOption<T>[] {
	return squad
		.map((player) => {
			const inPosition = ROLE_POSITION[role] === player.position;
			const factor = inPosition ? 1 : OUT_OF_POSITION_FACTOR;
			return {
				player,
				inPosition,
				factor,
				strength: player.overall * factor,
				expectedPct: Math.round(
					100 * factor * fitnessShare(player.fitness ?? 100),
				),
			};
		})
		.sort(
			(a, b) =>
				Number(b.inPosition) - Number(a.inPosition) ||
				b.strength - a.strength ||
				a.player.playerId - b.player.playerId,
		);
}

/** The bench for a role: same order as the lineup, each with the expected % (position factor x fitness). */
export function onOptions<T extends SlotCandidate>(
	bench: T[],
	role: Role,
): SlotOption<T>[] {
	return slotOptions(bench, role);
}

const YELLOW_THRESHOLDS = [5, 10, 15] as const;

/**
 * The next yellow-card count that brings a ban at this point of the season (yellowBan rules:
 * 5 by round 19 of 38, 10 by round 32, 15 any time), null when none is left.
 */
export function nextYellowBan(
	count: number,
	round: number,
	totalRounds = 38,
): number | null {
	for (const t of YELLOW_THRESHOLDS) {
		if (t > count && yellowBan(t, round, totalRounds) > 0) return t;
	}
	return null;
}
