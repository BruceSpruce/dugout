import { describe, expect, it } from "vitest";
import { headingPercentile } from "./attribute-draws";
import {
	ATTRIBUTE_IDS,
	aggregateAttributes,
	type Counters,
	leaguePercentiles,
	type PlayerAttributes,
	type PlayerInput,
	type Position,
} from "./attributes";
import { drawHeight } from "./height";
import { computeTierAttributes, type Tier, toScale } from "./tier-strength";

const ZERO: Counters = {
	goals: 0,
	penaltyScored: 0,
	shotsTotal: 0,
	shotsOn: 0,
	assists: 0,
	passesKey: 0,
	passesTotal: 0,
	dribblesSuccess: 0,
	tackles: 0,
	interceptions: 0,
	blocks: 0,
	duels: 0,
	duelsWon: 0,
	dribblesPast: 0,
	saves: 0,
	goalsConceded: 0,
	penaltySaved: 0,
	foulsCommitted: 0,
	yellowCards: 0,
	yellowRedCards: 0,
	redCards: 0,
};

let nextId = 1;

/** Synthetic player; counters are given per 90 and scaled to the minutes played. */
function player(
	position: Position,
	minutes: number,
	per90: Partial<Counters> = {},
	over: Partial<PlayerInput> = {},
): PlayerInput {
	const counters = { ...ZERO };
	for (const [k, v] of Object.entries(per90) as [keyof Counters, number][]) {
		counters[k] = (v * minutes) / 90;
	}
	const id = nextId++;
	return {
		playerId: id,
		name: `P${id}`,
		clubId: 1,
		position,
		minutes,
		ratingMinutes: minutes > 0 ? 6.5 : null,
		clubPlayedMinutes: 3420,
		heightCm: null,
		counters,
		...over,
	};
}

/** 8 playing players per position group with spread-out stats. */
function league(): PlayerInput[] {
	const out: PlayerInput[] = [];
	for (const pos of [
		"Goalkeeper",
		"Defender",
		"Midfielder",
		"Attacker",
	] as const) {
		for (let i = 0; i < 8; i++) {
			const f = 1 + i * 0.25;
			out.push(
				player(
					pos,
					1500 + i * 200,
					{
						goals: 0.1 * f,
						shotsOn: 0.3 * f,
						shotsTotal: 0.8 * f,
						passesKey: 0.5 * f,
						assists: 0.1 * f,
						dribblesSuccess: 0.4 * f,
						passesTotal: 30 * f,
						tackles: 1.5 * f,
						interceptions: 1 * f,
						blocks: 0.5 * f,
						dribblesPast: 1 / f,
						saves: 2 * f,
						goalsConceded: 2 / f,
						foulsCommitted: 1 / f,
						yellowCards: 0.2 / f,
						duels: 100,
						duelsWon: 40 + i * 4,
					},
					{ ratingMinutes: 6.2 + i * 0.1 },
				),
			);
		}
	}
	return out;
}

const aggKeys = [
	"attack",
	"creativity",
	"defense",
	"goalkeeping",
	"discipline",
	"overall",
] as const;

const STAT_IDS = [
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
	"discipline",
] as const;

const DRAWN_IDS = [
	"penalties",
	"penaltySaving",
	"sweeping",
	"pace",
	"stamina",
	"injuryProneness",
] as const;

const TIERS: Tier[] = [1, 2, 3, 4, 5];

const byId = (res: PlayerAttributes[], p: PlayerInput) => {
	const r = res.find((x) => x.playerId === p.playerId);
	if (!r) throw new Error(`no result for ${p.playerId}`);
	return r;
};

/** On the 1-99.9 scale with at most one decimal. */
const expectOnScale = (v: number) => {
	expect(v).toBeGreaterThanOrEqual(1);
	expect(v).toBeLessThanOrEqual(99.9);
	expect(Math.round(v * 10) / 10).toBe(v);
};

describe("computeTierAttributes: 18 attributes on the 1-99.9 scale", () => {
	it("(a) every attribute, the class and every aggregate are within 1-99.9 with one decimal", () => {
		const input = [
			...league(),
			player("Attacker", 0, {}, { ratingMinutes: null }),
			player("Attacker", 3000, { goals: 5, shotsOn: 9, shotsTotal: 20 }),
			player("Defender", 2000, { foulsCommitted: 6, redCards: 1 }),
		];
		for (const tier of TIERS) {
			for (const r of computeTierAttributes(input, tier)) {
				for (const id of ATTRIBUTE_IDS) expectOnScale(r.values[id]);
				expectOnScale(r.values.class);
				for (const k of aggKeys) expectOnScale(r[k]);
			}
		}
	});

	it("(b) a 0-minute player sits near the prior (25) and below the median of playing players", () => {
		const base = league();
		const zero = player("Midfielder", 0, {}, { ratingMinutes: null });
		const input = [...base, zero];
		const pct = leaguePercentiles(input).at(-1);
		const z = byId(computeTierAttributes(input, 1), zero);
		for (const id of STAT_IDS) {
			expect(Math.abs((pct?.[id] ?? 0) - 25)).toBeLessThanOrEqual(3);
			expect(Math.abs(z.values[id] - toScale(25))).toBeLessThanOrEqual(3);
		}
		const res = computeTierAttributes(input, 1);
		const mids = res.filter(
			(r) => r.position === "Midfielder" && r.minutes > 0,
		);
		const median = (k: (typeof aggKeys)[number]) =>
			[...mids.map((r) => r[k])].sort((x, y) => x - y)[
				Math.floor(mids.length / 2)
			] ?? 0;
		for (const k of [
			"attack",
			"creativity",
			"defense",
			"goalkeeping",
			"overall",
		] as const) {
			expect(z[k]).toBeLessThan(median(k));
		}
	});

	it("(c) more minutes at the same per-90 stats moves the player further from the prior", () => {
		const stats = { goals: 0.8, shotsOn: 2, shotsTotal: 4 };
		const few = player("Attacker", 300, stats);
		const many = player("Attacker", 3000, stats);
		const res = computeTierAttributes([...league(), few, many], 1);
		const prior = toScale(25);
		expect(Math.abs(byId(res, many).values.finishing - prior)).toBeGreaterThan(
			Math.abs(byId(res, few).values.finishing - prior),
		);
	});

	it("(d) more non-penalty goals per 90 give higher finishing and attack", () => {
		const low = player("Attacker", 2000, {
			goals: 0.1,
			shotsOn: 0.5,
			shotsTotal: 1.5,
		});
		const high = player("Attacker", 2000, {
			goals: 0.7,
			shotsOn: 0.5,
			shotsTotal: 1.5,
		});
		for (const tier of TIERS) {
			const res = computeTierAttributes([...league(), low, high], tier);
			expect(byId(res, high).values.finishing).toBeGreaterThan(
				byId(res, low).values.finishing,
			);
		}
		// The same player id (same heading) with more goals has higher attack.
		const alone = (p: PlayerInput) =>
			byId(computeTierAttributes([...league(), p], 1), low);
		expect(alone({ ...high, playerId: low.playerId }).attack).toBeGreaterThan(
			alone(low).attack,
		);
	});

	it("(e) more cards lower discipline", () => {
		const clean = player("Defender", 2000, { foulsCommitted: 0.8 });
		const dirty = player("Defender", 2000, {
			foulsCommitted: 0.8,
			yellowCards: 0.5,
			redCards: 0.1,
		});
		const res = computeTierAttributes([...league(), clean, dirty], 1);
		expect(byId(res, dirty).values.discipline).toBeLessThan(
			byId(res, clean).values.discipline,
		);
		expect(byId(res, dirty).discipline).toBeLessThan(
			byId(res, clean).discipline,
		);
	});

	it("(f) yields one result per input playerId, without duplicates", () => {
		const input = [...league(), player("Defender", 900)];
		const res = computeTierAttributes(input, 1);
		expect(res).toHaveLength(input.length);
		expect(new Set(res.map((r) => r.playerId)).size).toBe(input.length);
	});

	it("(g) the position and height are carried through to the result", () => {
		const gk = player(
			"Goalkeeper",
			2000,
			{ saves: 3, goalsConceded: 1 },
			{ heightCm: 193 },
		);
		const r = byId(computeTierAttributes([...league(), gk], 1), gk);
		expect(r.position).toBe("Goalkeeper");
		expect(r.heightCm).toBe(193);
		// @ts-expect-error position cannot be null
		const bad: PlayerInput = { ...gk, position: null };
		expect(bad).toBeDefined();
	});

	it("falls back to the league-wide distribution for small position groups", () => {
		const small = [
			...league().filter((p) => p.position !== "Goalkeeper"),
			player("Goalkeeper", 2000, { saves: 3 }),
		];
		const res = computeTierAttributes(small, 1);
		expect(res.every((r) => r.overall >= 1 && r.overall <= 99.9)).toBe(true);
	});

	it("aggregateAttributes of the returned values gives the returned aggregates (stored = computed)", () => {
		const input = [
			...league(),
			player("Attacker", 0, {}, { ratingMinutes: null }),
			player("Defender", 400, { tackles: 4 }, { heightCm: 199 }),
		];
		for (const tier of TIERS) {
			for (const r of computeTierAttributes(input, tier)) {
				const fromValues = aggregateAttributes(r.values, r.position);
				for (const k of aggKeys) expect(fromValues[k]).toBe(r[k]);
			}
		}
	});

	it("overall is today's aggregate weights plus 0.4 class", () => {
		const att = player("Attacker", 2500, { goals: 0.4, passesKey: 1 });
		const r = byId(computeTierAttributes([...league(), att], 1), att);
		const v = r.values;
		const attack =
			0.95 * (0.8 * v.finishing + 0.2 * v.shooting) + 0.05 * v.heading;
		const creativity = 0.6 * v.keyPassing + 0.2 * v.dribbling + 0.2 * v.passing;
		expect(
			Math.abs(r.overall - (0.45 * attack + 0.15 * creativity + 0.4 * v.class)),
		).toBeLessThanOrEqual(0.05);
	});
});

describe("drawn attributes and heading", () => {
	it("draws are deterministic across calls and differ between playerIds", () => {
		const input = league();
		const a = computeTierAttributes(input, 2);
		const b = computeTierAttributes(input, 2);
		expect(a).toEqual(b);
		// Two players with the same stats and position: same anchors, different draws.
		const stats = { goals: 0.3, shotsOn: 1, shotsTotal: 2, saves: 2 };
		const x = player("Attacker", 2000, stats);
		const y = player("Attacker", 2000, stats);
		const res = computeTierAttributes([...input, x, y], 1);
		const rx = byId(res, x);
		const ry = byId(res, y);
		expect(rx.values.finishing).toBe(ry.values.finishing);
		for (const id of DRAWN_IDS) {
			expect(rx.values[id]).not.toBe(ry.values[id]);
		}
	});

	it("discipline and injury proneness do not depend on the tier; finishing at tier 4 < tier 1", () => {
		const input = [...league(), player("Attacker", 2500, { goals: 0.6 })];
		const t1 = computeTierAttributes(input, 1);
		const t4 = computeTierAttributes(input, 4);
		for (const [i, a] of t1.entries()) {
			const b = t4[i];
			expect(b?.values.discipline).toBe(a.values.discipline);
			expect(b?.values.injuryProneness).toBe(a.values.injuryProneness);
			expect(b?.discipline).toBe(a.discipline);
			if (a.values.finishing > 1) {
				expect(b?.values.finishing ?? 99.9).toBeLessThan(a.values.finishing);
			}
			expect(b?.values.class ?? 99.9).toBeLessThanOrEqual(a.values.class);
			expect(b?.overall ?? 99.9).toBeLessThanOrEqual(a.overall);
		}
	});

	it("drawn attributes follow their anchors", () => {
		// Many players: the mean draw sits near the anchor (sd 8, clipped).
		const input = Array.from({ length: 30 }, () => league()).flat();
		for (const tier of [1, 5] as const) {
			const res = computeTierAttributes(input, tier);
			const mean = (f: (r: PlayerAttributes) => number) =>
				res.reduce((s, r) => s + f(r), 0) / res.length;
			expect(
				Math.abs(mean((r) => r.values.penalties - r.values.finishing)),
			).toBeLessThan(1.5);
			expect(
				Math.abs(mean((r) => r.values.penaltySaving - r.values.shotStopping)),
			).toBeLessThan(1.5);
			expect(Math.abs(mean((r) => r.values.injuryProneness) - 50)).toBeLessThan(
				1.5,
			);
		}
		const pace = (tier: Tier) =>
			computeTierAttributes(input, tier).reduce((s, r) => s + r.values.pace, 0);
		expect(pace(5)).toBeLessThan(pace(1));
	});

	it("heading grows with height (same player and seed)", () => {
		for (const position of ["Defender", "Attacker"] as const) {
			let prev = -1;
			for (const cm of [165, 175, 185, 195]) {
				const h = headingPercentile(7, position, cm);
				expect(h).toBeGreaterThanOrEqual(prev);
				prev = h;
			}
		}
		const short = player("Defender", 2000, {}, { heightCm: 172 });
		const tall = { ...short, heightCm: 196 };
		const rest = league();
		const a = byId(computeTierAttributes([...rest, short], 1), short);
		const b = byId(computeTierAttributes([...rest, tall], 1), short);
		expect(b.values.heading).toBeGreaterThan(a.values.heading);
		expect(b.defense).toBeGreaterThan(a.defense);
	});

	it("a missing height uses the drawn height of the player id", () => {
		expect(headingPercentile(42, "Midfielder", null)).toBe(
			headingPercentile(42, "Midfielder", drawHeight("Midfielder", "42")),
		);
	});
});
