// Which play-off competitions one card of the ladders shows. Pure module, shared by the ladders and
// the previous-round tab.

import { CAREER_LEAGUES, careerLeagueOf } from "~/engine/career-leagues";
import type { PlayoffSource } from "~/server/game/transition";

type Competition = { leagueApiId: number; squadSource: PlayoffSource };

/**
 * - `league`: the play-off of one league.
 * - `path`: Primera Federación, whose two ladders mix the clubs of both groups.
 * - `list`: Segunda Federación, one draw for all its groups: a finalist can come from a semi-final
 *   of another competition, so there are no ladders.
 * - `playout`: the play-out against relegation.
 */
export type PlayoffCard<T> = {
	key: string;
	/** The league of the first competition: it names the card. */
	leagueApiId: number;
	items: T[];
} & (
	| { kind: "league" | "list" | "playout" }
	| { kind: "path"; path: "A" | "B" }
);

function cardOf({
	leagueApiId,
	squadSource,
}: Competition):
	| { kind: "league" | "list" | "playout" }
	| { kind: "path"; path: "A" | "B" } {
	if (squadSource === "game_playout") return { kind: "playout" };
	const { country, tier } = careerLeagueOf(leagueApiId);
	if (country !== "Spain" || tier < 3) return { kind: "league" };
	if (tier > 3) return { kind: "list" };
	const [first] = CAREER_LEAGUES.filter(
		(l) => l.country === country && l.tier === tier,
	);
	return { kind: "path", path: first?.leagueApiId === leagueApiId ? "A" : "B" };
}

/** The cards of some play-off competitions in their order, the play-out last. */
export function playoffCards<T extends Competition>(
	items: readonly T[],
): PlayoffCard<T>[] {
	const cards = new Map<string, PlayoffCard<T>>();
	for (const item of items) {
		const card = cardOf(item);
		const key =
			card.kind === "league" || card.kind === "path"
				? String(item.leagueApiId)
				: card.kind;
		const known = cards.get(key);
		if (known) known.items.push(item);
		else {
			cards.set(key, {
				...card,
				key,
				leagueApiId: item.leagueApiId,
				items: [item],
			});
		}
	}
	return [...cards.values()].sort(
		(a, b) => Number(a.kind === "playout") - Number(b.kind === "playout"),
	);
}
