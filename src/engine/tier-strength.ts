// Career-wide attribute scale: stat attributes are percentiles within one competition, so a squad is
// shifted down by the offset of the level they were computed in, then mapped to 1-99.9. The game and
// every calibration / report path go through computeTierAttributes, so they measure one model.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import { drawAround, headingPercentile } from "./attribute-draws";
import {
	aggregateAttributes,
	type LeaguePercentiles,
	leaguePercentiles,
	type PlayerAttributes,
	type PlayerAttributeValues,
	type PlayerInput,
	round1,
	type StatAttributeId,
} from "./attributes";

/** Career tier of a squad's source competition: leagues 1-4, then the pool groups (5). */
export type Tier = 1 | 2 | 3 | 4 | 5;

/**
 * Percentile points taken off the skill attributes (all but discipline and injury proneness) and
 * the class per source tier, before the 1-99.9 scale; tier 1 is the reference. Until S-10 they
 * were taken off overall, attack and defense.
 *
 * Tuned 2026-11-28 with `calibration:report -- --promotion --source api --seasons 200 --seed 1`
 * (season 2024), with the soft floor below. Promoted clubs relegated again, target 25-35%:
 * 1↔2 32.8% (offset 0 gave 0.7%), 2↔3 25.2% (0.0%), 3↔4 27.9% (7.8%), 4↔5 27.3% (0.0%);
 * seeds 2 and 3 stay inside the target, as do 1000 seasons of seed 1 (32.7/27.0/28.4/28.6%).
 * Leagues 39-42 without promoted clubs keep passing their calibration gates (no refit).
 *
 * Re-measured 2026-12-01 after S-10 (offset per attribute, soft floor per attribute, then refit
 * FIT=1 of every league): 1↔2 25.5%, 2↔3 21.8%, 3↔4 25.8%, 4↔5 38.3%. The floor now acts on each
 * attribute, so weak lower-tier attributes lose less than the full offset. Outside the target at
 * 2↔3 and 4↔5; accepted by the owner, values kept (context: absolute-player-attributes).
 *
 * Re-measured 2026-12-03 with the event engine (match-simulation, refit of every league, 200
 * seasons): 1↔2 26.3%, 2↔3 23.2%, 3↔4 22.8%, 4↔5 41.0%. Outside the target at 2↔3, 3↔4 and
 * 4↔5; accepted by the owner, values kept.
 */
export const TIER_STRENGTH_OFFSET: Record<Tier, number> = {
	1: 0,
	2: 8,
	3: 21,
	4: 26,
	5: 39,
};

/**
 * Below this value the offset no longer subtracts: the rest of the scale is squeezed into
 * 0..floor. A hard clamp at 0 left 36-51% of the players of tiers 3-5 with overall 0.
 */
export const TIER_SOFT_FLOOR = 15;

/**
 * `x - offset` while that stays at or above the floor; lower values map linearly from
 * 0..offset+floor to 0..floor (continuous, order kept, never below 0). Not rounded.
 */
function lowered(x: number, offset: number): number {
	if (offset === 0 || x - offset >= TIER_SOFT_FLOOR) return x - offset;
	return (x * TIER_SOFT_FLOOR) / (offset + TIER_SOFT_FLOOR);
}

/** Percentile 0-100 to the attribute scale 1-99.9, one decimal. */
export const toScale = (x: number) => round1(1 + x * 0.989);

/** Stat attributes shifted by the tier offset (discipline is not). */
const SHIFTED_STATS = [
	"finishing",
	"shooting",
	"passing",
	"keyPassing",
	"dribbling",
	"tackling",
	"interceptions",
	"duels",
	"marking",
	"shotStopping",
] as const satisfies readonly StatAttributeId[];

/**
 * The 18 attributes and class of one player: stat skills, heading and class lowered by the tier
 * offset and scaled; discipline only scaled; drawn attributes around already-shifted anchors
 * (penalties: finishing; penalty saving and sweeping: shot stopping; pace and stamina: the mean
 * of the stat skills; injury proneness: 50), not shifted again.
 */
function tierValues(
	p: PlayerInput,
	pct: LeaguePercentiles,
	offset: number,
): PlayerAttributeValues {
	const skill = (x: number) => toScale(lowered(x, offset));
	const stats = Object.fromEntries(
		SHIFTED_STATS.map((id) => [id, skill(pct[id])]),
	) as Record<(typeof SHIFTED_STATS)[number], number>;
	const profile =
		SHIFTED_STATS.reduce((sum, id) => sum + stats[id], 0) /
		SHIFTED_STATS.length;
	const draw = (
		id:
			| "penalties"
			| "penaltySaving"
			| "sweeping"
			| "pace"
			| "stamina"
			| "injuryProneness",
		anchor: number,
	) => round1(drawAround(p.playerId, id, anchor));
	return {
		...stats,
		penalties: draw("penalties", stats.finishing),
		heading: skill(headingPercentile(p.playerId, p.position, p.heightCm)),
		penaltySaving: draw("penaltySaving", stats.shotStopping),
		sweeping: draw("sweeping", stats.shotStopping),
		pace: draw("pace", profile),
		stamina: draw("stamina", profile),
		discipline: toScale(pct.discipline),
		injuryProneness: draw("injuryProneness", 50),
		class: skill(pct.class),
	};
}

/**
 * Attributes of one competition's players on the career-wide scale: the single entry point.
 * `strengthOffset` is the competition's own shift in percentile points, on top of that of its tier
 * (a league of the registry: CareerLeague.strengthOffset). The aggregates are aggregateAttributes of
 * the returned (rounded) values.
 */
export function computeTierAttributes(
	players: PlayerInput[],
	tier: Tier,
	strengthOffset = 0,
	offsets: Record<Tier, number> = TIER_STRENGTH_OFFSET,
): PlayerAttributes[] {
	const offset = offsets[tier] + strengthOffset;
	const pct = leaguePercentiles(players);
	return players.map((p, i) => {
		const own = pct[i];
		if (!own)
			throw new Error(`tier-strength: no percentiles for ${p.playerId}`);
		const values = tierValues(p, own, offset);
		return {
			playerId: p.playerId,
			name: p.name,
			clubId: p.clubId,
			position: p.position,
			minutes: p.minutes,
			...aggregateAttributes(values, p.position),
			values,
			heightCm: p.heightCm,
		};
	});
}
