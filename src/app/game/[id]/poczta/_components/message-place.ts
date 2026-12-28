// The calendar place of an inbox message. Pure, no React.

import { CAREER_COUNTRIES } from "~/engine/career-leagues";
import { CALENDAR, type CupId } from "~/engine/world-calendar";
import type { InboxItem } from "~/server/game/inbox";

export type MessagePlace =
	| { kind: "cup"; cup: CupId; round: number }
	| { kind: "league"; step: number }
	| { kind: "seasonEnd" }
	| { kind: "season" };

/**
 * Where the message belongs: a cup draw to its own round; any other one to the league step of its
 * position, or only to the season when a country has a cup or a play-off there: the user can have
 * moved to another country since, so the position alone does not tell what he played.
 */
export function messagePlace(
	m: Pick<InboxItem, "kind" | "params" | "position">,
): MessagePlace {
	if (m.kind === "cupDraw" && "userIn" in m.params) {
		return { kind: "cup", cup: m.params.cup, round: m.params.round };
	}
	if (m.position >= CALENDAR.SEASON_END_POSITION) return { kind: "seasonEnd" };
	const step = CALENDAR.leagueStepOf(m.position);
	return step !== null &&
		CAREER_COUNTRIES.every((c) => CALENDAR.isLeaguePosition(m.position, c))
		? { kind: "league", step }
		: { kind: "season" };
}
