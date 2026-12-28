// Pure model of the inbox messages (no framework, no database): kinds, params, key and link.
// Server pages and the writers import it, so it must not live in a "use client" module.

import { z } from "zod";
import type { GoalOutcome } from "~/engine/board-goal";
import { CUP_RULES, isCupId } from "~/engine/cups";
import type { ClubMove } from "~/engine/season-transition";
import { CUP_DRAW_LEAD, type CupId } from "~/engine/world-calendar";

export type InboxKind =
	| "cupDraw"
	| "coachWindow"
	| "seasonEnd"
	| "worldMoves"
	| "coachOffers"
	| "transfers"
	| "generations";

export type CoachWindow = "summer" | "winter";

export type InboxMessage =
	| {
			kind: "cupDraw";
			params: {
				cup: CupId;
				round: number;
				userIn: boolean;
				opponentClubId: number | null;
				/** The user watched the draw to its end or skipped it (cup-draw-seen.ts); missing = not yet. */
				seen?: boolean;
			};
	  }
	| {
			kind: "coachWindow";
			params: { window: CoachWindow; sacked: number; hired: number };
	  }
	| {
			kind: "seasonEnd";
			params: {
				clubId: number;
				tier: number;
				place: number | null;
				outcome: GoalOutcome | null;
				move: ClubMove["kind"] | null;
			};
	  }
	| { kind: "worldMoves"; params: { promoted: number; relegated: number } }
	| { kind: "coachOffers"; params: { window: CoachWindow; count: number } }
	| { kind: "transfers"; params: { window: CoachWindow; count: number } }
	| {
			kind: "generations";
			params: {
				/** The user's club before the coach window; null = unemployed, both lists empty. */
				clubId: number | null;
				/** Player ids of that club's academy players and retirements. */
				joined: number[];
				retired: number[];
				worldJoined: number;
				worldRetired: number;
			};
	  };

export type InboxMessageParams = InboxMessage["params"];

const int = z.number().int();
const count = int.min(0);

const PARAMS_SCHEMAS = {
	cupDraw: z
		.object({
			cup: z.custom<CupId>((v) => typeof v === "number" && isCupId(v)),
			round: int.min(1),
			userIn: z.boolean(),
			opponentClubId: int.nullable(),
			seen: z.boolean().optional(),
		})
		.strict()
		.refine((p) => p.round <= CUP_RULES[p.cup].rounds),
	coachWindow: z
		.object({
			window: z.enum(["summer", "winter"]),
			sacked: count,
			hired: count,
		})
		.strict(),
	seasonEnd: z
		.object({
			clubId: int,
			tier: int,
			place: int.nullable(),
			outcome: z.enum(["failed", "met", "exceeded"]).nullable(),
			move: z.enum(["promoted", "playoff", "relegated"]).nullable(),
		})
		.strict(),
	worldMoves: z.object({ promoted: count, relegated: count }).strict(),
	coachOffers: z
		.object({ window: z.enum(["summer", "winter"]), count: int.min(1).max(3) })
		.strict(),
	transfers: z
		.object({ window: z.enum(["summer", "winter"]), count: int.min(1) })
		.strict(),
	generations: z
		.object({
			clubId: int.nullable(),
			joined: z.array(int),
			retired: z.array(int),
			worldJoined: count,
			worldRetired: count,
		})
		.strict()
		.refine(
			(p) => p.clubId !== null || (p.joined.length === 0 && !p.retired.length),
		),
} as const;

/** The key of a cup round's draw within a season. */
export const drawKey = (cup: number, round: number): string =>
	`${cup}:${round}`;

/** The key of the message of that draw (messageKey). */
export const cupDrawMessageKey = (cup: CupId, round: number): string =>
	`cupDraw:${drawKey(cup, round)}`;

/** Unique per game and season in the database. */
export function messageKey(message: InboxMessage): string {
	switch (message.kind) {
		case "cupDraw":
			return cupDrawMessageKey(message.params.cup, message.params.round);
		case "coachWindow":
			return `coachWindow:${message.params.window}`;
		case "seasonEnd":
			return "seasonEnd";
		case "worldMoves":
			return "worldMoves";
		case "coachOffers":
			return `coachOffers:${message.params.window}`;
		case "transfers":
			return `transfers:${message.params.window}`;
		case "generations":
			return "generations";
	}
}

export function messageHref(
	gameId: number,
	message: InboxMessage & { seasonNo: number },
): string {
	switch (message.kind) {
		case "cupDraw":
			return `/game/${gameId}/puchar?cup=${message.params.cup}`;
		case "coachWindow":
			return `/game/${gameId}/okno#s${message.seasonNo}-${message.params.window}`;
		case "seasonEnd":
		case "worldMoves":
			return `/game/${gameId}/sezon/${message.seasonNo}`;
		case "coachOffers":
			return `/game/${gameId}`;
		case "transfers":
			return `/game/${gameId}/transfery?okno=${message.seasonNo}-${message.params.window}`;
		case "generations":
			return message.params.clubId === null
				? `/game/${gameId}`
				: `/game/${gameId}/klub/${message.params.clubId}`;
	}
}

/** Strict validation of a stored `params` value; null when kind or shape is wrong. */
export function parseParams(
	kind: string,
	json: unknown,
): InboxMessageParams | null {
	if (!Object.hasOwn(PARAMS_SCHEMAS, kind)) return null;
	const schema = PARAMS_SCHEMAS[kind as InboxKind];
	const parsed = schema.safeParse(json);
	return parsed.success ? (parsed.data as InboxMessageParams) : null;
}

/**
 * What a message may tell before its draw is seen: of a pending draw (`pendingDraws`, drawKey) of the
 * current season a copy of the params without the opponent. The keys have no season, so a message of
 * another season is never pending.
 */
export function maskPendingDraw(
	message: { kind: InboxKind; seasonNo: number; params: InboxMessageParams },
	current: { seasonNo: number; pendingDraws: ReadonlySet<string> },
): { params: InboxMessageParams; drawPending: boolean } {
	const { kind, seasonNo, params } = message;
	const drawPending =
		kind === "cupDraw" &&
		"cup" in params &&
		seasonNo === current.seasonNo &&
		current.pendingDraws.has(drawKey(params.cup, params.round));
	return drawPending
		? { params: { ...params, opponentClubId: null }, drawPending }
		: { params, drawPending };
}

/** Where the game stands for the inbox: its season, position and reveal position (revealPosition). */
export type InboxAt = {
	seasonNo: number;
	currentRound: number;
	revealPosition: number;
};

/**
 * Whether a message stored at (`seasonNo`, `position`) is delivered: a cupDraw message (stored at
 * its round's cup position) once its draw position (position - CUP_DRAW_LEAD) is at most the
 * reveal position of the game's season, every other kind once the game has reached its position.
 * The SQL rule in inbox.ts (`delivered`) is the same.
 */
export function isDelivered(
	kind: InboxKind,
	seasonNo: number,
	position: number,
	at: InboxAt,
): boolean {
	const [p, limit] =
		kind === "cupDraw"
			? [position - CUP_DRAW_LEAD, at.revealPosition]
			: [position, at.currentRound];
	return seasonNo < at.seasonNo || (seasonNo === at.seasonNo && p <= limit);
}
