// Height model per position: one source of the distribution for the squad generator and the engine
// (substitute height for API players without one). Pure module: no DB, no framework.

import type { Position } from "./attributes";
import { createRng } from "./rng";

/**
 * Fitted once (2026-12-01) to API players with a height (dugout_player.height_cm), position = the one with the
 * most minutes in dugout_player_season_stats ("Forward" merged into Attacker); sample sd, observed min/max:
 *
 *   select case when s.position='Forward' then 'Attacker' else s.position end pos, count(*),
 *          avg(p.height_cm), stddev_samp(p.height_cm), min(p.height_cm), max(p.height_cm)
 *   from (select distinct on (player_id) player_id, position
 *         from (select player_id, position, sum(minutes) m from dugout_player_season_stats
 *               where position is not null group by player_id, position) x
 *         order by player_id, m desc) s
 *   join dugout_player p on p.id = s.player_id
 *   where p.height_cm is not null and (p.source_key is null or p.source_key not like 'gen:%')
 *   group by 1;
 *
 * n: Goalkeeper 907, Defender 2528, Midfielder 2300, Attacker 1963.
 */
export const HEIGHT_MODEL: Record<
	Position,
	{ mean: number; sd: number; min: number; max: number }
> = {
	Goalkeeper: { mean: 189.9, sd: 4.5, min: 176, max: 206 },
	Defender: { mean: 184.0, sd: 6.2, min: 158, max: 206 },
	Midfielder: { mean: 180.1, sd: 6.1, min: 157, max: 202 },
	Attacker: { mean: 180.9, sd: 6.6, min: 156, max: 210 },
};

/** FNV-1a 32-bit hash of a string. */
function hashString(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/**
 * Deterministic height in cm (integer within [min, max] of the position) from a string seed.
 * Uses its own RNG, so callers' random streams are untouched.
 */
export function drawHeight(position: Position, seed: string): number {
	const m = HEIGHT_MODEL[position];
	const rng = createRng(hashString(`height|${position}|${seed}`));
	// Box-Muller; 1 - rng() is in (0, 1].
	const z = Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
	const cm = Math.round(m.mean + z * m.sd);
	return Math.min(m.max, Math.max(m.min, cm));
}
