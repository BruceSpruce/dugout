// Pure model of the inbox messages (no framework, no database): kinds, params, key and link.
// Server pages and the writers import it, so it must not live in a "use client" module.

import { z } from "zod";
import type { GoalOutcome } from "~/engine/board-goal";
import { CUP_RULES } from "~/engine/cups";
import type { ClubMove } from "~/engine/season-transition";
import { type CupId, FA_CUP_ID, LEAGUE_CUP_ID } from "~/engine/world-calendar";

export type InboxKind =
	| "cupDraw"
	| "coachWindow"
	| "seasonEnd"
	| "worldMoves"
	| "coachOffers";

export type CoachWindow = "summer" | "winter";

export type InboxMessage =
	| {
			kind: "cupDraw";
			params: {
				cup: CupId;
				round: number;
				userIn: boolean;
				opponentClubId: number | null;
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
	| { kind: "coachOffers"; params: { window: CoachWindow; count: number } };

export type InboxMessageParams = InboxMessage["params"];

const int = z.number().int();
const count = int.min(0);

const PARAMS_SCHEMAS = {
	cupDraw: z
		.object({
			cup: z.union([z.literal(LEAGUE_CUP_ID), z.literal(FA_CUP_ID)]),
			round: int.min(1),
			userIn: z.boolean(),
			opponentClubId: int.nullable(),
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
} as const;

/** Unique per game and season in the database. */
export function messageKey(message: InboxMessage): string {
	switch (message.kind) {
		case "cupDraw":
			return `cupDraw:${message.params.cup}:${message.params.round}`;
		case "coachWindow":
			return `coachWindow:${message.params.window}`;
		case "seasonEnd":
			return "seasonEnd";
		case "worldMoves":
			return "worldMoves";
		case "coachOffers":
			return `coachOffers:${message.params.window}`;
	}
}

export function messageHref(
	gameId: number,
	message: InboxMessage & { seasonNo: number },
): string {
	switch (message.kind) {
		case "cupDraw":
			return `/game/${gameId}/puchar`;
		case "coachWindow":
			return `/game/${gameId}/okno#s${message.seasonNo}-${message.params.window}`;
		case "seasonEnd":
		case "worldMoves":
			return `/game/${gameId}/sezon/${message.seasonNo}`;
		case "coachOffers":
			return `/game/${gameId}`;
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
