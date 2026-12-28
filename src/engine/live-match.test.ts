import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { flatValues } from "./__fixtures__/attribute-values";
import type { PlayerAttributes, Position } from "./attributes";
import {
	DRAW_PCT_RANGE,
	GOALS_RANGE,
	HOME_WIN_PCT_RANGE,
} from "./calibration-report";
import { liveStats } from "./live-calibration";
import {
	aiLiveTeam,
	deriveSeed,
	EXTRA_TIME_END,
	endMinuteOf,
	impulseFactor,
	injuryAutoSubs,
	type Knockout,
	kickoffRatings,
	LIVE_MODEL,
	type LiveChange,
	type LiveEvent,
	type LiveModel,
	type LiveResult,
	type LiveSetup,
	type LiveTeam,
	liveCondition,
	liveValue,
	playLive,
	validateChange,
} from "./live-match";
import {
	expectedGoalsRatings,
	MATCH_MODEL,
	type MatchModel,
	scoreProbabilities,
} from "./match";
import { freshState, STATE_MODEL } from "./player-state";
import type { SeasonFixture } from "./season";
import {
	DEFAULT_TACTIC,
	FORMATIONS,
	OUT_OF_POSITION_FACTOR,
	teamRatings,
} from "./tactics";

let nextId = 1;
const player = (
	clubId: number,
	position: Position,
	overall: number,
): PlayerAttributes => ({
	playerId: nextId++,
	name: `P${nextId}`,
	clubId,
	position,
	minutes: 2000,
	attack: position === "Attacker" ? 70 : position === "Midfielder" ? 50 : 20,
	creativity: 50,
	defense: 50,
	goalkeeping: position === "Goalkeeper" ? 70 : 0,
	discipline: 50,
	overall,
	values: flatValues(),
	heightCm: null,
});

/**
 * PL-like squad: 11 starters around `base` (attackers +4, keeper and defenders -2, so attack
 * exceeds defense as in real ratings), a bench of 9 at -benchGap.
 */
const squadOf = (clubId: number, base: number, benchGap = 7) => {
	const spec: [Position, number, number, number][] = [
		["Goalkeeper", 1, 1, -2],
		["Defender", 4, 3, -2],
		["Midfielder", 4, 3, 0],
		["Attacker", 2, 2, 4],
	];
	return spec.flatMap(([pos, starters, bench, offset]) => [
		...Array.from({ length: starters }, () =>
			player(clubId, pos, base + offset),
		),
		...Array.from({ length: bench }, () =>
			player(clubId, pos, base + offset - benchGap),
		),
	]);
};

/** 20 clubs with starter levels 57..76 and every home/away pairing once (380 fixtures). */
const league = (benchGap = 7) => {
	const squads = new Map<number, PlayerAttributes[]>();
	for (let c = 1; c <= 20; c++) squads.set(c, squadOf(c, 56 + c, benchGap));
	const fixtures: SeasonFixture[] = [];
	for (let h = 1; h <= 20; h++) {
		for (let a = 1; a <= 20; a++) {
			if (h !== a) fixtures.push({ round: 1, homeClubId: h, awayClubId: a });
		}
	}
	return { squads, fixtures };
};

const LEAGUE = league();
const teamOf = (
	squads: Map<number, PlayerAttributes[]>,
	clubId: number,
): LiveTeam => aiLiveTeam(clubId, squads.get(clubId) ?? [], DEFAULT_TACTIC);

const setupOf = (
	home: LiveTeam,
	away: LiveTeam,
	userSide: LiveSetup["userSide"] = "home",
): LiveSetup => ({ round: 1, userSide, home, away, states: {} });

/** No cards, injuries, fatigue or AI substitutions: no change points at all. */
const QUIET: LiveModel = {
	...LIVE_MODEL,
	aiFatigueSubs: 0,
	state: {
		...STATE_MODEL,
		yellowBase: 0,
		redBase: 0,
		injuryRate: 0,
		fitnessCost: 0,
	},
};

/** No boost of substitutes, for tests that need a substitution to change nothing by itself. */
const NO_IMPULSE: LiveModel["impulse"] = { bonus: [0, 0], minutes: [5, 15] };

const firstSeed = (pred: (seed: number) => boolean, from = 1): number => {
	for (let s = from; s < from + 5000; s++) if (pred(s)) return s;
	throw new Error("no seed found");
};

const H = teamOf(LEAGUE.squads, 10);
const A = teamOf(LEAGUE.squads, 11);
const starter = (t: LiveTeam, i: number) => {
	const p = t.eleven[i];
	if (!p) throw new Error("empty slot");
	return p.playerId;
};
const benchAt = (t: LiveTeam, i: number) => {
	const p = t.bench[i];
	if (!p) throw new Error("short bench");
	return p.playerId;
};
const sub = (minute: number, out: number, inId: number): LiveChange => ({
	minute,
	by: "player",
	kind: "sub",
	out,
	in: inId,
});

describe("determinizm i stabilnosc (1.2)", () => {
	it("ten sam setup, seed i zmiany daja identyczna os czasu", () => {
		const changes = [sub(55, starter(H, 9), benchAt(H, 0))];
		const a = playLive(setupOf(H, A), 42, changes, 90);
		const b = playLive(setupOf(H, A), 42, changes, 90);
		expect(a).toEqual(b);
		expect(playLive(setupOf(H, A), 43, changes, 90).events).not.toEqual(
			a.events,
		);
	});

	it("zdarzenia do minuty zmiany sa identyczne z wariantem bez zmiany", () => {
		let checked = 0;
		for (let seed = 1; seed <= 200; seed++) {
			const base = playLive(setupOf(H, A), seed, [], 90);
			for (const [minute, change] of [
				[60, sub(60, starter(H, 5), benchAt(H, 0))],
				[
					30,
					{
						minute: 30,
						by: "player",
						kind: "tactic",
						formation: "4-3-3",
						style: "attacking",
					},
				],
			] as const) {
				if (!validateChange(setupOf(H, A), seed, [], change).ok) continue;
				const changed = playLive(setupOf(H, A), seed, [change], 90);
				const upToChange = (r: typeof base) =>
					r.events.filter(
						(e) =>
							e.minute < minute ||
							(e.minute === minute && e.kind !== "sub" && e.kind !== "tactic"),
					);
				expect(upToChange(changed)).toEqual(upToChange(base));
				checked++;
			}
		}
		expect(checked).toBeGreaterThan(300);
	});

	it("odczyt do minuty m to prefiks pelnego meczu", () => {
		const full = playLive(setupOf(H, A), 7, [], 90);
		const half = playLive(setupOf(H, A), 7, [], 45);
		expect(half.events).toEqual(full.events.filter((e) => e.minute <= 45));
		expect(half.finished).toBe(false);
		expect(half.outcome).toBeUndefined();
		expect(full.finished).toBe(true);
		expect(full.events.at(-1)?.kind).toBe("full-time");
		expect(full.events.some((e) => e.kind === "half-time")).toBe(true);
	});
});

describe("model meczu z setupu (real-squad-calibration p4)", () => {
	const STRONG = teamOf(LEAGUE.squads, 20);
	const WEAK = teamOf(LEAGUE.squads, 1);
	const withModel = (setup: LiveSetup, matchModel: MatchModel): LiveSetup => ({
		...setup,
		matchModel,
	});
	const homeWinShare = (setup: LiveSetup, seeds: number): number => {
		let wins = 0;
		for (let seed = 1; seed <= seeds; seed++) {
			const { score } = playLive(setup, seed, [], 90);
			if (score.home > score.away) wins++;
		}
		return wins / seeds;
	};

	it("brak matchModel = MATCH_MODEL: zapis sprzed zmiany odtwarza sie identycznie", () => {
		for (let seed = 1; seed <= 30; seed++) {
			const changes = [sub(60, starter(H, 9), benchAt(H, 0))];
			expect(
				playLive(withModel(setupOf(H, A), MATCH_MODEL), seed, changes, 90),
			).toEqual(playLive(setupOf(H, A), seed, changes, 90));
		}
	});

	it("setup.matchModel wygrywa z model.match (rozegrany mecz nie zmienia sie po kalibracji)", () => {
		const fitted: MatchModel = {
			...MATCH_MODEL,
			strengthBeta: 0.035,
			logBaseGoals: 0.05,
		};
		const setup = withModel(setupOf(H, A), fitted);
		for (let seed = 1; seed <= 30; seed++) {
			const own = playLive(setup, seed, [], 90);
			expect(
				playLive(setup, seed, [], 90, {
					...LIVE_MODEL,
					match: { ...MATCH_MODEL, strengthBeta: 0.09 },
				}),
			).toEqual(own);
			expect(
				playLive(setupOf(H, A), seed, [], 90, { ...LIVE_MODEL, match: fitted }),
			).toEqual(own);
		}
	});

	it("inna beta w setupie daje inny rozklad wynikow", () => {
		const setup = setupOf(STRONG, WEAK, null);
		const low = homeWinShare(
			withModel(setup, { ...MATCH_MODEL, strengthBeta: 0.02 }),
			600,
		);
		const high = homeWinShare(
			withModel(setup, { ...MATCH_MODEL, strengthBeta: 0.09 }),
			600,
		);
		expect(high - low).toBeGreaterThan(0.15);
	});
});

describe("przesuniecie ocen trenera (coach-strength-effect p1)", () => {
	const shiftedSetup = (home: number, away: number): LiveSetup =>
		setupOf({ ...H, ratingOffset: home }, { ...A, ratingOffset: away });

	it("oceny startowe przesuniete o offset z setupu, brak pola = 0", () => {
		const base = kickoffRatings(setupOf(H, A));
		const r = kickoffRatings(shiftedSetup(1, -0.5));
		expect(r.home.attack).toBeCloseTo(base.home.attack + 1, 12);
		expect(r.home.defense).toBeCloseTo(base.home.defense + 1, 12);
		expect(r.away.attack).toBeCloseTo(base.away.attack - 0.5, 12);
		expect(r.away.defense).toBeCloseTo(base.away.defense - 0.5, 12);
		expect(kickoffRatings(shiftedSetup(0, 0))).toEqual(base);
	});

	it("λ startowe i po zmianie liczone z ocen przesunietych o offset", () => {
		const setup = shiftedSetup(1, -1);
		const lambdaOf = (
			r: ReturnType<typeof playLive>,
			home: LiveTeam,
			away: LiveTeam,
		) => {
			// QUIET: no fatigue, so a slot's value is the player's overall.
			const players = new Map(
				[...home.eleven, ...home.bench, ...away.eleven, ...away.bench].flatMap(
					(p) => (p ? [[p.playerId, p] as const] : []),
				),
			);
			const ratingsOf = (
				slots: typeof r.onPitch.home,
				team: LiveTeam,
				offset: number,
			) => {
				const t = teamRatings(
					slots.map((x) => ({
						role: x.role,
						player:
							x.playerId === null ? null : (players.get(x.playerId) ?? null),
					})),
					team.tactic,
				);
				return { attack: t.attack + offset, defense: t.defense + offset };
			};
			return expectedGoalsRatings(
				ratingsOf(r.onPitch.home, home, 1),
				ratingsOf(r.onPitch.away, away, -1),
			);
		};
		const start = playLive(setup, 4, [], 0, QUIET);
		const l0 = lambdaOf(start, H, A);
		expect(start.sides.home.lambda).toBeCloseTo(l0.home, 12);
		expect(start.sides.away.lambda).toBeCloseTo(l0.away, 12);
		const plain = playLive(setupOf(H, A), 4, [], 0, QUIET);
		expect(start.sides.home.lambda).toBeGreaterThan(plain.sides.home.lambda);
		expect(start.sides.away.lambda).toBeLessThan(plain.sides.away.lambda);

		const change = sub(30, starter(H, 9), benchAt(H, 0));
		// Without the boost a slot's value is still the player's overall.
		const after = playLive(setup, 4, [change], 30, {
			...QUIET,
			impulse: NO_IMPULSE,
		});
		expect(after.onPitch.home.some((x) => x.playerId === benchAt(H, 0))).toBe(
			true,
		);
		const l1 = lambdaOf(after, H, A);
		expect(after.sides.home.lambda).toBeCloseTo(l1.home, 12);
		expect(after.sides.away.lambda).toBeCloseTo(l1.away, 12);
	});
});

describe("zgodnosc z siatka bez punktow zmiany (1.3)", () => {
	it("3000 meczow: srednia goli i % gospodarzy w ±3% od siatki wynikow", () => {
		const N = 3000;
		let goals = 0;
		let homeWins = 0;
		let expGoals = 0;
		let expHome = 0;
		for (let i = 0; i < N; i++) {
			const f = LEAGUE.fixtures[i % LEAGUE.fixtures.length];
			if (!f) continue;
			const home = teamOf(LEAGUE.squads, f.homeClubId);
			const away = teamOf(LEAGUE.squads, f.awayClubId);
			const r = playLive(
				setupOf(home, away, null),
				deriveSeed(3, i),
				[],
				90,
				QUIET,
			);
			expect(
				r.events.every((e) =>
					["goal", "shot", "error", "half-time", "full-time"].includes(e.kind),
				),
			).toBe(true);
			goals += r.score.home + r.score.away;
			if (r.score.home > r.score.away) homeWins++;
			const slots = (t: LiveTeam) =>
				FORMATIONS[t.tactic.formation].map((role, j) => ({
					role,
					player: t.eleven[j] ?? null,
				}));
			const l = expectedGoalsRatings(
				teamRatings(slots(home), home.tactic),
				teamRatings(slots(away), away.tactic),
			);
			const grid = scoreProbabilities(l.home, l.away, QUIET.match.drawRho);
			grid.forEach((row, x) => {
				row.forEach((p, y) => {
					expGoals += p * (x + y);
					if (x > y) expHome += p;
				});
			});
		}
		expect(Math.abs(goals / expGoals - 1)).toBeLessThan(0.03);
		expect(Math.abs(homeWins / expHome - 1)).toBeLessThan(0.03);
	});
});

describe("realizm z AI po obu stronach (1.4)", () => {
	it("3000 meczow PL-podobnych: gole, gospodarze i remisy w zakresach PRD", () => {
		const s = liveStats(LEAGUE.squads, LEAGUE.fixtures, 3000, 11);
		expect(s.goalsPerMatch).toBeGreaterThanOrEqual(GOALS_RANGE[0]);
		expect(s.goalsPerMatch).toBeLessThanOrEqual(GOALS_RANGE[1]);
		expect(s.homeWinPct).toBeGreaterThanOrEqual(HOME_WIN_PCT_RANGE[0]);
		expect(s.homeWinPct).toBeLessThanOrEqual(HOME_WIN_PCT_RANGE[1]);
		expect(s.drawPct).toBeGreaterThanOrEqual(DRAW_PCT_RANGE[0]);
		expect(s.drawPct).toBeLessThanOrEqual(DRAW_PCT_RANGE[1]);
		expect(s.injuriesPerMatch).toBeGreaterThan(1);
		expect(s.yellowsPerMatch).toBeGreaterThan(3);
	});
});

describe("kierunek: zmiany zmeczonych od 60' (1.5)", () => {
	it("druzyna robiaca zmiany ma wyzsza srednia roznice bramek niz bez zmian", () => {
		// A deep bench (2 points below the starters): fresh substitutes beat tired starters from ~60'.
		const { squads, fixtures } = league(2);
		const N = 3000;
		let withSubs = 0;
		let without = 0;
		let fatigueSubs = 0;
		for (let i = 0; i < N; i++) {
			const f = fixtures[i % fixtures.length];
			if (!f) continue;
			const home = teamOf(squads, f.homeClubId);
			const away = teamOf(squads, f.awayClubId);
			const seed = deriveSeed(5, i);
			const ai = playLive(setupOf(home, away, null), seed, [], 90);
			withSubs += ai.score.home - ai.score.away;
			fatigueSubs += ai.events.filter(
				(e) => e.kind === "sub" && e.side === "home" && e.minute >= 60,
			).length;
			const user = setupOf(home, away, "home");
			const changes = injuryAutoSubs(user, seed, [], 90);
			const passive = playLive(user, seed, changes, 90);
			without += passive.score.home - passive.score.away;
		}
		expect(fatigueSubs / N).toBeGreaterThan(1);
		expect(withSubs / N).toBeGreaterThan(without / N + 0.015);
	}, 60_000);
});

describe("reguly zmian (1.6)", () => {
	const setup = setupOf(H, A);

	it("limit 5 zmian", () => {
		const changes: LiveChange[] = [];
		for (let k = 0; k < 5; k++) {
			const c = sub(10 + k, starter(H, 1 + k), benchAt(H, k));
			expect(validateChange(setup, 1, changes, c)).toEqual({ ok: true });
			changes.push(c);
		}
		const sixth = sub(20, starter(H, 7), benchAt(H, 5));
		const v = validateChange(setup, 1, changes, sixth);
		expect(v.ok).toBe(false);
		if (!v.ok) {
			expect(v.error).toEqual({ code: "subsLimit", params: { max: 5 } });
		}
		expect(playLive(setup, 1, changes, 20).subsLeft.home).toBe(0);
	});

	it("zawodnik po zejsciu nie wraca, schodzacy musi byc na boisku", () => {
		const out = starter(H, 9);
		const first = sub(30, out, benchAt(H, 0));
		const back = validateChange(
			setup,
			1,
			[first],
			sub(40, starter(H, 10), out),
		);
		expect(back.ok).toBe(false);
		if (!back.ok) expect(back.error).toEqual({ code: "subInNotOnBench" });
		const gone = validateChange(setup, 1, [first], sub(40, out, benchAt(H, 1)));
		expect(gone.ok).toBe(false);
		if (!gone.ok) expect(gone.error).toEqual({ code: "subOutNotOnPitch" });
	});

	it("zmiana tylko w biezacej minucie < 90 i nie przed poprzednia", () => {
		const late = validateChange(
			setup,
			1,
			[],
			sub(90, starter(H, 9), benchAt(H, 0)),
		);
		expect(late.ok).toBe(false);
		if (!late.ok) expect(late.error).toEqual({ code: "matchOver" });
		const first = sub(50, starter(H, 9), benchAt(H, 0));
		expect(
			validateChange(setup, 1, [first], sub(40, starter(H, 8), benchAt(H, 1)))
				.ok,
		).toBe(false);
		expect(
			validateChange(
				setupOf(H, A, null),
				1,
				[],
				sub(10, starter(H, 9), benchAt(H, 0)),
			).ok,
		).toBe(false);
	});

	it("czerwona kartka: 10 na boisku i nizsze λ", () => {
		const reds: LiveModel = {
			...QUIET,
			state: { ...QUIET.state, redBase: 0.05 },
		};
		const seed = firstSeed((s) =>
			playLive(setup, s, [], 90, reds).events.some(
				(e) => e.kind === "red" && e.side === "home" && e.minute < 88,
			),
		);
		const red = playLive(setup, seed, [], 90, reds).events.find(
			(e) => e.kind === "red" && e.side === "home",
		);
		const m = red?.minute ?? 0;
		const before = playLive(setup, seed, [], m - 1, reds);
		const after = playLive(setup, seed, [], m, reds);
		const filled = (r: typeof after) =>
			r.onPitch.home.filter((s) => s.playerId !== null).length;
		expect(filled(before)).toBe(11);
		expect(filled(after)).toBe(10);
		expect(after.sides.home.lambda).toBeLessThan(before.sides.home.lambda);
		expect(after.sides.away.lambda).toBeGreaterThan(before.sides.away.lambda);
		// A dismissed player cannot be replaced.
		const v = validateChange(
			setup,
			seed,
			[],
			sub(m, red?.playerId ?? 0, benchAt(H, 0)),
			reds,
		);
		expect(v.ok).toBe(false);
	});

	const injuries: LiveModel = {
		...QUIET,
		state: { ...QUIET.state, injuryRate: 0.3 },
	};

	it("kontuzja rywala: zmiana AI w tej samej minucie", () => {
		const seed = firstSeed((s) =>
			playLive(setup, s, [], 90, injuries).events.some(
				(e) => e.kind === "injury" && e.side === "away",
			),
		);
		const r = playLive(setup, seed, [], 90, injuries);
		const injury = r.events.find(
			(e) => e.kind === "injury" && e.side === "away",
		);
		const subEvent = r.events.find(
			(e) =>
				e.kind === "sub" &&
				e.side === "away" &&
				e.playerId === injury?.playerId,
		);
		expect(subEvent?.minute).toBe(injury?.minute);
		expect(subEvent?.by).toBe("ai");
		const at = playLive(setup, seed, [], injury?.minute ?? 0, injuries);
		expect(at.onPitch.away.filter((s) => s.playerId !== null).length).toBe(11);
	});

	it("kontuzja zawodnika gracza: 10 na boisku, potem jawna zmiana AI w minucie kontuzji", () => {
		const seed = firstSeed((s) =>
			playLive(setup, s, [], 90, injuries).events.some(
				(e) => e.kind === "injury" && e.side === "home" && e.minute < 85,
			),
		);
		const injury = playLive(setup, seed, [], 90, injuries).events.find(
			(e) => e.kind === "injury" && e.side === "home",
		);
		const m = injury?.minute ?? 0;
		const id = injury?.playerId ?? 0;
		const paused = playLive(setup, seed, [], m, injuries);
		expect(paused.onPitch.home.filter((s) => s.playerId !== null).length).toBe(
			10,
		);
		expect(paused.sides.home.vacancies).toContain(id);
		expect(injuryAutoSubs(setup, seed, [], m, injuries)).toEqual([]);
		// The user can replace the injured player himself at m.
		expect(
			validateChange(setup, seed, [], sub(m, id, benchAt(H, 0)), injuries).ok,
		).toBe(true);
		const changes = injuryAutoSubs(setup, seed, [], m + 1, injuries);
		const ai = changes.find((c) => c.kind === "sub" && c.out === id);
		expect(ai).toMatchObject({ minute: m, by: "ai", kind: "sub", out: id });
		const resumed = playLive(setup, seed, changes, m, injuries);
		expect(resumed.onPitch.home.filter((s) => s.playerId !== null).length).toBe(
			11,
		);
		expect(resumed.sides.home.vacancies).not.toContain(id);
	});

	it("zmiana formacji i stylu: zdarzenie w relacji, styl ofensywny podnosi λ", () => {
		const change: LiveChange = {
			minute: 20,
			by: "player",
			kind: "tactic",
			formation: "4-3-3",
			style: "attacking",
		};
		const before = playLive(setup, 3, [], 20, QUIET);
		const after = playLive(setup, 3, [change], 20, QUIET);
		expect(after.events.at(-1)).toMatchObject({
			kind: "tactic",
			formation: "4-3-3",
		});
		expect(after.sides.home.tactic).toEqual({
			formation: "4-3-3",
			style: "attacking",
		});
		expect(after.onPitch.home.map((s) => s.role)).toEqual(FORMATIONS["4-3-3"]);
		expect(after.sides.home.lambda).toBeGreaterThan(before.sides.home.lambda);
	});
});

describe("zmiana λ zmienia gole po zmianie", () => {
	it("styl defensywny od 1' daje mniej goli gospodarzy, ofensywny wiecej (3000 meczow)", () => {
		const N = 3000;
		const setup = setupOf(H, A, "home");
		const style = (s: "attacking" | "defensive"): LiveChange[] => [
			{
				minute: 1,
				by: "player",
				kind: "tactic",
				formation: H.tactic.formation,
				style: s,
			},
		];
		const meanHome = (changes: LiveChange[]) => {
			let goals = 0;
			for (let i = 0; i < N; i++) {
				const seed = deriveSeed(17, i);
				goals += playLive(setup, seed, changes, 90, QUIET).score.home;
			}
			return goals / N;
		};
		const base = meanHome([]);
		const defensive = meanHome(style("defensive"));
		const attacking = meanHome(style("attacking"));
		expect(defensive).toBeLessThan(base * 0.95);
		expect(attacking).toBeGreaterThan(base * 1.05);
	}, 30_000);

	it("zmiana od 45': pierwsza polowa bez zmian, oslabienie i wzmocnienie symetrycznie (5000 meczow)", () => {
		const N = 5000;
		const setup = setupOf(H, A, "home");
		const change = (style: "attacking" | "defensive"): LiveChange[] => [
			{
				minute: 45,
				by: "player",
				kind: "tactic",
				formation: H.tactic.formation,
				style,
			},
		];
		const goals = { base: 0, defensive: 0, attacking: 0 };
		for (let i = 0; i < N; i++) {
			const seed = deriveSeed(19, i);
			const base = playLive(setup, seed, [], 90, QUIET);
			const own = (r: LiveResult) =>
				r.events.filter(
					(e) => e.kind === "goal" && e.side === "home" && e.minute > 45,
				).length;
			const firstHalf = (r: LiveResult) =>
				r.events.filter((e) => e.minute <= 45 && e.kind !== "tactic");
			goals.base += own(base);
			for (const style of ["defensive", "attacking"] as const) {
				const r = playLive(setup, seed, change(style), 90, QUIET);
				expect(firstHalf(r)).toEqual(firstHalf(base));
				goals[style] += own(r);
			}
		}
		const weaker = goals.defensive / goals.base;
		const stronger = goals.attacking / goals.base;
		// styleShift 2 x strengthBeta 0.055: λ x 1.116 or / 1.116.
		expect(weaker).toBeLessThan(0.95);
		expect(stronger).toBeGreaterThan(1.05);
		expect(Math.abs(weaker * stronger - 1)).toBeLessThan(0.05);
	}, 60_000);
});

describe("zmiana neutralna dla λ (1.9)", () => {
	it("20000 meczow: % remisow rozni sie o mniej niz 0,7 pp", () => {
		const N = 20000;
		const homeBase = teamOf(LEAGUE.squads, 10);
		const cm = homeBase.eleven[5];
		if (!cm) throw new Error("no CM");
		// Twin coming on at 60' at the starter's live fitness at 60' (and the matching pre-match
		// value): the same value and condition from then on, so neutral.
		const twinFitness = 100 - (STATE_MODEL.fitnessCost * 60) / 90;
		const twin: PlayerAttributes = {
			...cm,
			playerId: 999_001,
			overall: (cm.overall * twinFitness) / 100,
		};
		const home = { ...homeBase, bench: [twin, ...homeBase.bench.slice(0, 8)] };
		const setup: LiveSetup = {
			...setupOf(home, A, "home"),
			states: { [twin.playerId]: { ...freshState(), fitness: twinFitness } },
		};
		const swap = [sub(60, cm.playerId, twin.playerId)];
		// The boost would make the twin stronger than the starter: off.
		const model: LiveModel = { ...LIVE_MODEL, impulse: NO_IMPULSE };
		const at61 = (changes: LiveChange[]) =>
			playLive(setup, 1, changes, 61, model).sides.home.lambda;
		expect(at61(swap)).toBeCloseTo(at61([]), 10);
		let drawsBase = 0;
		let drawsSwap = 0;
		for (let i = 0; i < N; i++) {
			const seed = deriveSeed(9, i);
			const a = playLive(setup, seed, [], 90, model);
			const b = playLive(setup, seed, swap, 90, model);
			if (a.score.home === a.score.away) drawsBase++;
			if (b.score.home === b.score.away) drawsSwap++;
		}
		expect(Math.abs(drawsBase - drawsSwap) / N).toBeLessThan(0.007);
	}, 30_000);
});

describe("kondycja liniowa w meczu (lineup-subs-hints)", () => {
	it("wartosc = przedmeczowa x zywa / startowa kondycja x pozycja, bez f^2", () => {
		const overall = 70 * 0.77; // effectiveOverall at fitness 77
		expect(liveValue(overall, 77, 0, 1)).toBeCloseTo(70 * 0.77, 12);
		expect(liveValue(overall, 77, 45, 1)).toBeCloseTo(
			(70 * (77 - STATE_MODEL.fitnessCost / 2)) / 100,
			12,
		);
		expect(liveValue(overall, 77, 0, OUT_OF_POSITION_FACTOR)).toBeCloseTo(
			70 * 0.77 * OUT_OF_POSITION_FACTOR,
			12,
		);
		expect(liveValue(0, 0, 30, 1)).toBe(0);
		expect(liveValue(50, 1, 900, 1)).toBe(0);
	});

	it("kondycja w silniku zdarzen na starcie = fitness / 100 (x pozycja), potem spada z zywa", () => {
		expect(liveCondition(77, 0, 1)).toBeCloseTo(0.77, 12);
		expect(liveCondition(77, 0, OUT_OF_POSITION_FACTOR)).toBeCloseTo(
			0.77 * OUT_OF_POSITION_FACTOR,
			12,
		);
		expect(liveCondition(77, 90, 1)).toBeCloseTo(
			(77 - STATE_MODEL.fitnessCost) / 100,
			12,
		);
		expect(liveCondition(3, 120, 1)).toBe(0);
	});

	it("wartosci na boisku w meczu: start = overall z setupu, spadek wg kondycji zywej", () => {
		const states = Object.fromEntries(
			H.eleven.flatMap((p) =>
				p ? [[p.playerId, { ...freshState(), fitness: 80 }]] : [],
			),
		);
		const setup: LiveSetup = { ...setupOf(H, A, null), states };
		const at0 = playLive(setup, 3, [], 0, QUIET);
		const quietCost = { ...QUIET, state: { ...QUIET.state, fitnessCost: 18 } };
		const at45 = playLive(setup, 3, [], 45, quietCost);
		for (const [i, slot] of at0.sides.home.slots.entries()) {
			const p = H.eleven[i];
			if (!p || slot.playerId !== p.playerId) continue;
			expect(slot.value).toBeCloseTo(p.overall, 10);
			const later = at45.sides.home.slots.find(
				(x) => x.playerId === p.playerId,
			);
			if (later) {
				expect(later.value).toBeCloseTo((p.overall * (80 - 9)) / 80, 10);
			}
		}
	});
});

describe("impuls zmiennika (sub-impulse-cards p1)", () => {
	const PLAIN: LiveModel = { ...LIVE_MODEL, impulse: NO_IMPULSE };
	/** QUIET: no fatigue, so a value is overall x boost. */
	const quietPlain: LiveModel = { ...QUIET, impulse: NO_IMPULSE };
	const incoming = benchAt(H, 0);
	const change = sub(30, starter(H, 9), incoming);
	const slotOf = (r: LiveResult, id: number) => {
		const slot = [...r.onPitch.home, ...r.onPitch.away].find(
			(x) => x.playerId === id,
		);
		if (!slot) throw new Error("not on the pitch");
		return slot;
	};

	it("wzor: pelny bonus w 0. i 1. minucie, liniowo do 1 po czasie trwania", () => {
		const impulse = { bonus: 0.1, minutes: 10 };
		expect(impulseFactor(impulse, 0)).toBeCloseTo(1.1, 12);
		expect(impulseFactor(impulse, 1)).toBeCloseTo(1.1, 12);
		expect(impulseFactor(impulse, 6)).toBeCloseTo(1.05, 12);
		expect(impulseFactor(impulse, 10)).toBeCloseTo(1.01, 12);
		expect(impulseFactor(impulse, 11)).toBe(1);
		expect(impulseFactor(impulse, 90)).toBe(1);
		expect(impulseFactor(undefined, 1)).toBe(1);
	});

	it("bonus 5-15% i czas 5-15 minut z oboma koncami (500 seedow)", () => {
		const bonuses: number[] = [];
		const durations = new Set<number>();
		for (let seed = 1; seed <= 500; seed++) {
			const at = (minute: number) =>
				slotOf(playLive(setupOf(H, A), seed, [change], minute, QUIET), incoming)
					.impulse;
			const bonus = at(30);
			bonuses.push(bonus);
			expect(at(31)).toBeCloseTo(bonus, 12);
			let duration = 0;
			while (duration < 20 && at(31 + duration) > 0) duration++;
			durations.add(duration);
		}
		expect(Math.min(...bonuses)).toBeGreaterThanOrEqual(0.05);
		expect(Math.max(...bonuses)).toBeLessThanOrEqual(0.15 + 1e-12);
		expect(Math.min(...bonuses)).toBeLessThan(0.055);
		expect(Math.max(...bonuses)).toBeGreaterThan(0.145);
		expect([...durations].sort((a, b) => a - b)).toEqual(
			Array.from({ length: 11 }, (_, i) => 5 + i),
		);
	}, 30_000);

	it("deterministycznie; wartosc na boisku = overall x (1 + impuls)", () => {
		const r = playLive(setupOf(H, A), 8, [change], 33, QUIET);
		expect(playLive(setupOf(H, A), 8, [change], 33, QUIET)).toEqual(r);
		const slot = slotOf(r, incoming);
		expect(slot.impulse).toBeGreaterThan(0);
		expect(slot.value).toBeCloseTo(
			(H.bench[0]?.overall ?? 0) * (1 + slot.impulse),
			10,
		);
	});

	it("brak dla wyjsciowej jedenastki i dla zmiany w 0. minucie", () => {
		const before = sub(0, starter(H, 9), incoming);
		for (const minute of [0, 1, 6]) {
			const r = playLive(setupOf(H, A), 3, [before], minute, QUIET);
			for (const slot of [...r.onPitch.home, ...r.onPitch.away]) {
				expect(slot.impulse).toBe(0);
			}
		}
	});

	it("obie strony: zmiany AI i gracza daja impuls", () => {
		const model: LiveModel = {
			...QUIET,
			state: { ...QUIET.state, injuryRate: 0.3 },
		};
		const setup = setupOf(H, A);
		const seed = firstSeed((s) =>
			playLive(setup, s, [], 90, model).events.some(
				(e) => e.kind === "sub" && e.side === "away" && e.by === "ai",
			),
		);
		const ai = playLive(setup, seed, [], 90, model).events.find(
			(e) => e.kind === "sub" && e.side === "away",
		);
		const at = playLive(setup, seed, [], ai?.minute ?? 0, model);
		expect(slotOf(at, ai?.inPlayerId ?? 0).impulse).toBeGreaterThan(0);
		const user = playLive(setup, 3, [change], 30, QUIET);
		expect(slotOf(user, incoming).impulse).toBeGreaterThan(0);
	});

	it("λ tuz po zmianie wyzsza niz bez impulsu, po wygasnieciu taka sama", () => {
		const setup = setupOf(H, A);
		for (let seed = 1; seed <= 30; seed++) {
			const lambda = (model: LiveModel, minute: number) =>
				playLive(setup, seed, [change], minute, model).sides.home.lambda;
			expect(lambda(QUIET, 30)).toBeGreaterThan(lambda(quietPlain, 30));
			// The longest boost ends with the 45th minute.
			expect(lambda(QUIET, 45)).toBeCloseTo(lambda(quietPlain, 45), 12);
		}
	});

	it("kartki, kontuzje i zmiany meczu 90-minutowego sa takie same bez impulsu", () => {
		// Deep benches, AI on both sides: fatigue and injury substitutions.
		const { squads, fixtures } = league(2);
		const KINDS = new Set(["yellow", "second-yellow", "red", "injury", "sub"]);
		let subs = 0;
		let differs = 0;
		for (let i = 0; i < 500; i++) {
			const f = fixtures[i % fixtures.length];
			if (!f) continue;
			const setup = setupOf(
				teamOf(squads, f.homeClubId),
				teamOf(squads, f.awayClubId),
				null,
			);
			const seed = deriveSeed(23, i);
			const a = playLive(setup, seed, [], 90);
			const b = playLive(setup, seed, [], 90, PLAIN);
			const timeline = (r: LiveResult) =>
				r.events.filter((e) => KINDS.has(e.kind));
			expect(timeline(a)).toEqual(timeline(b));
			subs += a.events.filter((e) => e.kind === "sub").length;
			if (JSON.stringify(a.events) !== JSON.stringify(b.events)) differs++;
		}
		expect(subs).toBeGreaterThan(500);
		// Sanity: the boost changes what is played.
		expect(differs).toBeGreaterThan(0);
	}, 60_000);
});

describe("stan po meczu", () => {
	it("tylko przy 90': kondycja proporcjonalna do minut, forma wg wyniku", () => {
		const changes = [sub(60, starter(H, 9), benchAt(H, 0))];
		// QUIET with the fitness cost back: the drop after the match = the in-match one.
		const costly: LiveModel = {
			...QUIET,
			state: { ...QUIET.state, fitnessCost: STATE_MODEL.fitnessCost },
		};
		const r = playLive(setupOf(H, A), 5, changes, 90, costly);
		const outcome = r.outcome;
		if (!outcome) throw new Error("no outcome");
		expect(outcome.played).toHaveLength(23);
		const out = outcome.players.find((p) => p.playerId === starter(H, 9));
		const inP = outcome.players.find((p) => p.playerId === benchAt(H, 0));
		expect(out?.minutes).toBe(60);
		expect(inP?.minutes).toBe(30);
		expect(out?.state.fitness).toBeCloseTo(
			100 - (STATE_MODEL.fitnessCost * 60) / 90,
			10,
		);
		expect(inP?.state.fitness).toBeCloseTo(
			100 - (STATE_MODEL.fitnessCost * 30) / 90,
			10,
		);
		const result = Math.sign(r.score.home - r.score.away);
		expect(Math.sign(out?.state.form ?? 0)).toBe(result);
		expect(outcome.players.some((p) => p.playerId === benchAt(H, 1))).toBe(
			false,
		);
	});

	it("strzelec gola jest na boisku jego druzyny", () => {
		for (let seed = 1; seed <= 50; seed++) {
			const r = playLive(setupOf(H, A), seed, [], 90);
			for (const g of r.events.filter((e) => e.kind === "goal")) {
				const team = g.side === "home" ? H : A;
				const ids = [...team.eleven, ...team.bench].map((p) => p?.playerId);
				expect(ids).toContain(g.playerId);
			}
		}
	});
});

describe("przejecie meczu przez AI (exit-and-resume, faza 1)", () => {
	const setup = setupOf(H, A);
	const takeover = (minute: number): LiveChange => ({
		minute,
		by: "ai",
		kind: "takeover",
	});
	const injuries: LiveModel = {
		...QUIET,
		state: { ...QUIET.state, injuryRate: 0.3 },
	};
	// A deep bench (2 points below the starters): the AI makes fatigue subs from 60'.
	const DEEP = league(2);
	const HD = teamOf(DEEP.squads, 10);
	const AD = teamOf(DEEP.squads, 11);
	const deep = setupOf(HD, AD);
	const homeSubs = (r: ReturnType<typeof playLive>) =>
		r.events.filter((e) => e.kind === "sub" && e.side === "home");
	const injuredHome = (r: ReturnType<typeof playLive>) =>
		new Set(
			r.events
				.filter((e) => e.kind === "injury" && e.side === "home")
				.map((e) => e.playerId),
		);

	it("zdarzenia przed minuta przejecia i inne niz zmiany w tej minucie sa jak bez przejecia; wynik deterministyczny", () => {
		let checked = 0;
		for (let seed = 1; seed <= 200; seed++) {
			const base = playLive(setup, seed, [], 90);
			for (const m of [30, 70]) {
				const changes = [takeover(m)];
				const taken = playLive(setup, seed, changes, 90);
				const upTo = (r: typeof base) =>
					r.events.filter(
						(e) => e.minute < m || (e.minute === m && e.kind !== "sub"),
					);
				expect(upTo(taken)).toEqual(upTo(base));
				expect(
					taken.events.some((e) => (e.kind as string) === "takeover"),
				).toBe(false);
				checked++;
			}
		}
		expect(checked).toBe(400);
		const a = playLive(setup, 42, [takeover(30)], 90);
		expect(playLive(setup, 42, [takeover(30)], 90)).toEqual(a);
	});

	it("po przejeciu AI robi zmiany zmeczonych od 60' po stronie gracza", () => {
		let fatigue = 0;
		for (let seed = 1; seed <= 30; seed++) {
			expect(homeSubs(playLive(deep, seed, [], 90))).toHaveLength(0);
			const r = playLive(deep, seed, [takeover(30)], 90);
			const injured = injuredHome(r);
			const subs = homeSubs(r).filter((e) => !injured.has(e.playerId));
			for (const e of subs) {
				expect(e.by).toBe("ai");
				expect(e.minute).toBeGreaterThanOrEqual(LIVE_MODEL.aiSubFrom);
			}
			expect(subs.length).toBeLessThanOrEqual(LIVE_MODEL.aiFatigueSubs);
			fatigue += subs.length;
		}
		expect(fatigue).toBeGreaterThanOrEqual(1);
	});

	it("AI nie zdejmuje zawodnika, ktory wszedl z lawki w tym meczu (poza kontuzjowanym)", () => {
		let aiSubs = 0;
		for (let seed = 1; seed <= 60; seed++) {
			const r = playLive(
				deep,
				seed,
				[sub(40, starter(HD, 10), benchAt(HD, 0)), takeover(41)],
				90,
			);
			const injured = injuredHome(r);
			const cameOn = new Set<number>();
			for (const e of homeSubs(r)) {
				if (e.by === "ai" && !injured.has(e.playerId as number)) {
					expect(cameOn.has(e.playerId as number)).toBe(false);
					aiSubs++;
				}
				if (e.inPlayerId !== undefined) cameOn.add(e.inPlayerId);
			}
		}
		expect(aiSubs).toBeGreaterThanOrEqual(1);
	});

	it("po przejeciu kontuzjowany jest zmieniany w tej samej minucie, injuryAutoSubs nic nie dodaje", () => {
		const firstHomeInjury = (s: number) =>
			playLive(setup, s, [], 90, injuries).events.find(
				(e) => e.kind === "injury" && e.side === "home",
			);
		const seed = firstSeed((s) => {
			const i = firstHomeInjury(s);
			return i !== undefined && i.minute > 5 && i.minute < 85;
		});
		const injury = firstHomeInjury(seed);
		const m = injury?.minute ?? 0;
		const changes = [takeover(m - 3)];
		const r = playLive(setup, seed, changes, 90, injuries);
		expect(
			r.events.find((e) => e.kind === "injury" && e.side === "home"),
		).toEqual(injury);
		const replaced = homeSubs(r).find((e) => e.playerId === injury?.playerId);
		expect(replaced).toMatchObject({ minute: m, by: "ai" });
		const at = playLive(setup, seed, changes, m, injuries);
		expect(at.onPitch.home.filter((s) => s.playerId !== null).length).toBe(11);
		expect(at.sides.home.vacancies).toEqual([]);
		expect(injuryAutoSubs(setup, seed, changes, 90, injuries)).toBe(changes);
	});

	it("wolne miejsce z chwili przejecia jest uzupelnione w minucie przejecia", () => {
		const seed = firstSeed((s) =>
			playLive(setup, s, [], 90, injuries).events.some(
				(e) => e.kind === "injury" && e.side === "home" && e.minute < 80,
			),
		);
		const injury = playLive(setup, seed, [], 90, injuries).events.find(
			(e) => e.kind === "injury" && e.side === "home",
		);
		const k = injury?.minute ?? 0;
		const id = injury?.playerId ?? 0;
		const t = k + 3;
		const changes = [takeover(t)];
		expect(
			playLive(setup, seed, changes, t - 1, injuries).sides.home.vacancies,
		).toContain(id);
		const at = playLive(setup, seed, changes, t, injuries);
		expect(at.sides.home.vacancies).toEqual([]);
		expect(homeSubs(at).find((e) => e.playerId === id)).toMatchObject({
			minute: t,
			by: "ai",
		});
		expect(at.subsLeft.home).toBeLessThan(LIVE_MODEL.maxSubs);
		// Injury exactly in the takeover minute: filled at once, nothing left for injuryAutoSubs.
		const same = [takeover(k)];
		const atK = playLive(setup, seed, same, k, injuries);
		expect(atK.sides.home.vacancies).toEqual([]);
		expect(homeSubs(atK).find((e) => e.playerId === id)).toMatchObject({
			minute: k,
			by: "ai",
		});
		expect(injuryAutoSubs(setup, seed, same, 90, injuries)).toBe(same);
	});

	it("limit 5 zmian liczony razem ze zmianami gracza sprzed przejecia", () => {
		const userSubs = (n: number) =>
			Array.from({ length: n }, (_, k) =>
				sub(10 + k, starter(HD, 1 + k), benchAt(HD, k)),
			);
		let reachedLimit = 0;
		for (let seed = 1; seed <= 30; seed++) {
			const four = playLive(deep, seed, [...userSubs(4), takeover(20)], 90);
			expect(homeSubs(four).length).toBeLessThanOrEqual(LIVE_MODEL.maxSubs);
			if (homeSubs(four).length === LIVE_MODEL.maxSubs) {
				expect(four.subsLeft.home).toBe(0);
				const last = homeSubs(four).at(-1);
				// The limit is reached by an AI fatigue sub after the takeover.
				if (
					last?.by === "ai" &&
					last.minute >= LIVE_MODEL.aiSubFrom &&
					!injuredHome(four).has(last.playerId)
				) {
					reachedLimit++;
				}
			}
			const five = playLive(deep, seed, [...userSubs(5), takeover(20)], 90);
			expect(homeSubs(five)).toHaveLength(LIVE_MODEL.maxSubs);
			expect(homeSubs(five).every((e) => e.by === "player")).toBe(true);
		}
		expect(reachedLimit).toBeGreaterThanOrEqual(1);
	});

	it("reguly: przejecie przy userSide null, drugie przejecie i zmiana gracza po przejeciu sa odrzucane", () => {
		expect(validateChange(setup, 1, [], takeover(30))).toEqual({ ok: true });
		const noUser = validateChange(setupOf(H, A, null), 1, [], takeover(30));
		expect(noUser.ok).toBe(false);
		const taken = [takeover(30)];
		for (const change of [
			takeover(30),
			takeover(40),
			sub(30, starter(H, 9), benchAt(H, 0)),
			sub(40, starter(H, 9), benchAt(H, 0)),
			{
				minute: 40,
				by: "player",
				kind: "tactic",
				formation: "4-3-3",
				style: "attacking",
			} as const,
		]) {
			const v = validateChange(setup, 1, taken, change);
			expect(v).toEqual({ ok: false, error: { code: "aiInCharge" } });
		}
		// A stored user change after the takeover is ignored by the replay.
		const ignored = playLive(
			setup,
			1,
			[...taken, sub(40, starter(H, 9), benchAt(H, 0))],
			90,
			QUIET,
		);
		expect(homeSubs(ignored).some((e) => e.by === "player")).toBe(false);
	});
});

describe("pin meczow 90 minut (season-transition p1)", () => {
	// Regenerate only after an intended change of the 90-minute match: UPDATE_LIVE_PIN=1 npx vitest run src/engine/live-match.test.ts
	const PIN_URL = new URL(
		"./__fixtures__/live-match-pin.json",
		import.meta.url,
	);
	const SEEDS = 200;

	type PinMatch = {
		seed: number;
		score: string;
		/** Every event in order, ";"-separated (see encodeEvent). */
		events: string;
		/** Hash of today's LiveOutcome fields. */
		outcome: string;
	};

	// Own player ids: the pin must not depend on how many players other tests create first.
	const pinTeam = (clubId: number, base: number, benchGap: number): LiveTeam =>
		aiLiveTeam(
			clubId,
			squadOf(clubId, base, benchGap).map((p, i) => ({
				...p,
				playerId: clubId * 100 + i,
			})),
			DEFAULT_TACTIC,
		);

	/** All fields of an event; a field unknown today is appended, so it breaks the pin. */
	const encodeEvent = (event: LiveEvent): string => {
		const {
			minute,
			side,
			kind,
			playerId,
			inPlayerId,
			by,
			formation,
			style,
			...rest
		} = event;
		const known = [
			minute,
			side,
			kind,
			playerId,
			inPlayerId,
			by,
			formation,
			style,
		]
			.map((v) => (v === undefined ? "" : String(v)))
			.join(",");
		return Object.keys(rest).length === 0
			? known
			: `${known},${JSON.stringify(rest)}`;
	};

	/** Explicit projection: fields added to LiveOutcome later do not change the hash. */
	const outcomeHash = (outcome: LiveResult["outcome"]): string => {
		if (!outcome) throw new Error("no outcome");
		const projection = {
			players: outcome.players.map((p) => [
				p.playerId,
				p.clubId,
				p.minutes,
				p.yellow,
				p.red,
				p.injured,
				p.state.fitness,
				p.state.form,
				p.state.yellowCount,
				p.state.suspendedFor,
				p.state.injuredFor,
				p.stats,
			]),
			played: outcome.played,
		};
		return createHash("sha256")
			.update(JSON.stringify(projection))
			.digest("hex")
			.slice(0, 16);
	};

	const pinMatch = (seed: number, r: LiveResult): PinMatch => ({
		seed,
		score: `${r.score.home}-${r.score.away}`,
		events: r.events.map(encodeEvent).join(";"),
		outcome: outcomeHash(r.outcome),
	});

	const scenarios = (): Record<string, (seed: number) => LiveResult> => {
		// AI on both sides, deep benches: fatigue and injury substitutions.
		const ai = setupOf(pinTeam(10, 66, 2), pinTeam(11, 67, 2), null);
		// Managed home side with tired players: manual changes, automatic injury subs, takeover.
		const home = pinTeam(10, 66, 7);
		const managed: LiveSetup = {
			...setupOf(home, pinTeam(11, 67, 7), "home"),
			states: Object.fromEntries(
				home.eleven.flatMap((p, i) =>
					p && i % 2 === 0
						? [[p.playerId, { ...freshState(), fitness: 60 + i }]]
						: [],
				),
			),
		};
		const manual: LiveChange[] = [
			{
				minute: 30,
				by: "player",
				kind: "tactic",
				formation: "4-3-3",
				style: "attacking",
			},
			sub(55, starter(home, 9), benchAt(home, 0)),
			sub(70, starter(home, 5), benchAt(home, 1)),
		];
		return {
			ai: (seed) => playLive(ai, seed, [], 90),
			managed: (seed) => {
				const takeover: LiveChange[] =
					seed % 2 === 0 ? [{ minute: 75, by: "ai", kind: "takeover" }] : [];
				const changes = injuryAutoSubs(
					managed,
					seed,
					[...manual, ...takeover],
					90,
				);
				return playLive(managed, seed, changes, 90);
			},
		};
	};

	/** sha256 prefix of the encoded event list (keeps a large pin under Biome's file size limit). */
	const eventsHash = (events: string): string =>
		createHash("sha256").update(events).digest("hex").slice(0, 16);

	/**
	 * Compares the scenarios with the pin at `url` (UPDATE_LIVE_PIN=1 writes it instead);
	 * `hashEvents` stores the event list as eventsHash.
	 */
	const checkPin = (
		url: URL,
		played: Record<string, (seed: number) => LiveResult>,
		hashEvents = false,
	) => {
		const actual = Object.fromEntries(
			Object.entries(played).map(([name, play]) => [
				name,
				Array.from({ length: SEEDS }, (_, i) => {
					const match = pinMatch(i + 1, play(i + 1));
					return hashEvents
						? { ...match, events: eventsHash(match.events) }
						: match;
				}),
			]),
		);
		if (process.env.UPDATE_LIVE_PIN === "1") {
			mkdirSync(new URL(".", url), { recursive: true });
			writeFileSync(url, `${JSON.stringify(actual, null, "\t")}\n`);
			throw new Error("pin regenerated: run again without UPDATE_LIVE_PIN");
		}
		const pin: Record<string, PinMatch[]> = JSON.parse(
			readFileSync(url, "utf8"),
		);
		expect(Object.keys(actual)).toEqual(Object.keys(pin));
		for (const [name, matches] of Object.entries(actual)) {
			expect(pin[name]).toHaveLength(SEEDS);
			for (const [i, match] of matches.entries()) {
				const pinned = pin[name]?.[i];
				const label = `scenario ${name}, seed ${match.seed}`;
				// Split so that a failure shows the first differing event.
				expect(match.events.split(";"), label).toEqual(
					pinned?.events.split(";"),
				);
				expect(match, label).toEqual(pinned);
			}
		}
	};

	it("200 seedow: zdarzenia, wynik i stan po meczu jak w pinie", () => {
		checkPin(PIN_URL, scenarios());
	});

	// Knockout matches as the play-offs play them (no extraTime flag: extra time, then penalties),
	// pinned before league-cup p1 added the knockout without extra time; events as hashes.
	it("200 seedow: mecze pucharowe (dogrywka i karne) jak w pinie (league-cup p1)", () => {
		const knockout = (k: Knockout, userSide: LiveSetup["userSide"] = null) => ({
			...setupOf(pinTeam(10, 66, 2), pinTeam(11, 67, 2), userSide),
			knockout: k,
		});
		const final = knockout({});
		const neutral = knockout({ neutral: true });
		const secondLeg = knockout({ firstLeg: { home: 0, away: 1 } });
		const managed = knockout({}, "home");
		const manual: LiveChange[] = [
			sub(55, starter(managed.home, 9), benchAt(managed.home, 0)),
			sub(100, starter(managed.home, 5), benchAt(managed.home, 1)),
		];
		checkPin(
			new URL("./__fixtures__/knockout-pin.json", import.meta.url),
			{
				final: (seed) => playLive(final, seed, [], EXTRA_TIME_END),
				neutral: (seed) => playLive(neutral, seed, [], EXTRA_TIME_END),
				secondLeg: (seed) => playLive(secondLeg, seed, [], EXTRA_TIME_END),
				managed: (seed) =>
					playLive(
						managed,
						seed,
						injuryAutoSubs(managed, seed, manual, EXTRA_TIME_END),
						EXTRA_TIME_END,
					),
			},
			true,
		);
	}, 60_000);
});

describe("mecz pucharowy (season-transition p1)", () => {
	const finalOf = (
		userSide: LiveSetup["userSide"] = "home",
		knockout: Knockout = {},
	): LiveSetup => ({ ...setupOf(H, A, userSide), knockout });
	const AI = finalOf(null);
	const level = (r: LiveResult) => r.score.home === r.score.away;
	const at90 = (setup: LiveSetup, seed: number, model = LIVE_MODEL) =>
		playLive({ ...setup, knockout: undefined }, seed, [], 90, model);
	const full = (
		setup: LiveSetup,
		seed: number,
		changes: LiveChange[] = [],
		model = LIVE_MODEL,
	) => playLive(setup, seed, changes, EXTRA_TIME_END, model);
	const kinds = (r: LiveResult) => r.events.map((e) => e.kind);
	/** Seed of a final that is level after 90' (and, optionally, more). */
	const drawSeed = (
		setup: LiveSetup = AI,
		pred: (r: LiveResult) => boolean = () => true,
		model = LIVE_MODEL,
	) =>
		firstSeed((s) => {
			const r = full(setup, s, [], model);
			return r.outcome?.extraTime === true && pred(r);
		});

	it("endMinuteOf: remis (w dwumeczu: w sumie) to 120, inaczej 90", () => {
		const draw = { home: 1, away: 1 };
		const win = { home: 1, away: 0 };
		expect(endMinuteOf({}, draw)).toBe(90);
		expect(endMinuteOf({ knockout: {} }, draw)).toBe(120);
		expect(endMinuteOf({ knockout: {} }, win)).toBe(90);
		const second = { knockout: { firstLeg: { home: 0, away: 1 } } };
		expect(endMinuteOf(second, win)).toBe(120);
		expect(endMinuteOf(second, draw)).toBe(90);
	});

	it("minuty 1-90 jak w meczu ligowym (te same gole, kartki i kontuzje)", () => {
		const regular = (r: LiveResult) =>
			r.events.filter(
				(e) =>
					e.minute < 90 ||
					(e.minute === 90 &&
						!["sub", "full-time", "extraTimeStart"].includes(e.kind)),
			);
		for (let seed = 1; seed <= 100; seed++) {
			expect(regular(full(AI, seed))).toEqual(regular(at90(AI, seed)));
		}
	});

	it("final: remis po 90' to dogrywka do 120", () => {
		const seed = drawSeed();
		expect(level(at90(AI, seed))).toBe(true);
		const mid = playLive(AI, seed, [], 90);
		expect(mid.finished).toBe(false);
		expect(mid.outcome).toBeUndefined();
		expect(mid.events.at(-1)).toMatchObject({
			minute: 90,
			kind: "extraTimeStart",
		});
		const r = full(AI, seed);
		expect(r.minute).toBe(120);
		expect(r.finished).toBe(true);
		expect(playLive(AI, seed, [], 150)).toEqual(r);
		expect(kinds(r)).not.toContain("full-time");
		expect(r.events.find((e) => e.kind === "extraTimeHalf")?.minute).toBe(105);
		expect(r.events.find((e) => e.kind === "extraTimeEnd")?.minute).toBe(120);
		const minutes = r.outcome?.players.map((p) => p.minutes) ?? [];
		expect(Math.max(...minutes)).toBe(120);
		const whole = r.outcome?.players.find((p) => p.minutes === 120);
		expect(whole?.state.fitness).toBeCloseTo(
			100 - (STATE_MODEL.fitnessCost * 120) / 90,
			10,
		);
		// In-match fatigue goes on past 90'.
		const slot = r.onPitch.home.find((s) => s.playerId === whole?.playerId);
		const before = mid.onPitch.home.find((s) => s.playerId === whole?.playerId);
		if (slot && before) expect(slot.value).toBeLessThan(before.value);
	});

	it("rozstrzygniety po 90' konczy sie w 90 jak mecz ligowy", () => {
		const seed = firstSeed((s) => !level(at90(AI, s)));
		const r = full(AI, seed);
		expect(r.minute).toBe(90);
		expect(r).toEqual(playLive(AI, seed, [], 90));
		expect(r.events).toEqual(at90(AI, seed).events);
		expect(r.events.at(-1)?.kind).toBe("full-time");
		expect(r.outcome?.extraTime).toBe(false);
		expect(r.outcome?.penalties).toBeUndefined();
	});

	it("rewanz: wynik wyrownujacy sume daje dogrywke, rozstrzygnieta suma konczy w 90", () => {
		const win = firstSeed((s) => {
			const { score } = at90(AI, s);
			return score.home - score.away === 1;
		});
		const levelling = finalOf(null, { firstLeg: { home: 0, away: 1 } });
		expect(playLive(levelling, win, [], 90).finished).toBe(false);
		expect(full(levelling, win).minute).toBe(120);
		const draw = drawSeed();
		const decided = finalOf(null, { firstLeg: { home: 2, away: 0 } });
		const r = full(decided, draw);
		expect(r.minute).toBe(90);
		expect(r.finished).toBe(true);
		expect(r.outcome?.extraTime).toBe(false);
	});

	it("a match that does not decide the tie ends at 90 with any result, as a league match", () => {
		const first = finalOf(null, { decides: false, countYellows: false });
		expect(endMinuteOf(first, { home: 1, away: 1 })).toBe(90);
		const draws = { n: 0 };
		for (let seed = 1; seed <= 100; seed++) {
			const r = full(first, seed);
			expect(r.minute).toBe(90);
			expect(r.finished).toBe(true);
			expect(r.outcome?.penalties).toBeUndefined();
			expect(r.outcome?.extraTime).toBe(false);
			expect(r.events).toEqual(at90(AI, seed).events);
			if (level(r)) draws.n++;
		}
		expect(draws.n).toBeGreaterThan(5);
	});

	it("remis po 120' to seria karnych z rozstrzygnieciem, forma jak po remisie", () => {
		const seed = drawSeed(AI, level);
		const r = full(AI, seed);
		const kicks = r.events.filter((e) => e.kind === "penalty");
		const end = r.events.at(-1);
		const shootout = r.outcome?.penalties;
		if (!shootout || !end) throw new Error("no shootout");
		expect(kicks.length).toBeGreaterThanOrEqual(6);
		expect(shootout.home).not.toBe(shootout.away);
		expect(end).toMatchObject({
			minute: 120,
			kind: "shootoutEnd",
			side: shootout.home > shootout.away ? "home" : "away",
			penalties: shootout,
		});
		expect(kicks.at(-1)?.penalties).toEqual(shootout);
		expect(kicks.filter((k) => k.scored)).toHaveLength(
			shootout.home + shootout.away,
		);
		// Takers are players on the pitch after 120'.
		for (const k of kicks) {
			const on = r.onPitch[k.side ?? "home"].map((s) => s.playerId);
			expect(on).toContain(k.playerId);
		}
		// The goals are those of the 120 minutes, without the shootout.
		expect(r.score.home).toBe(r.score.away);
		expect(r.outcome?.players.every((p) => p.state.form === 0)).toBe(true);
		expect(playLive(AI, seed, [], 119).events).toEqual(
			r.events.filter((e) => e.minute < 120),
		);
	});

	it("karne po rewanzu z wygrana w tym meczu: forma tez jak po remisie", () => {
		const second = finalOf(null, { firstLeg: { home: 0, away: 1 } });
		const seed = drawSeed(
			second,
			(r) => r.outcome?.penalties !== undefined && !level(r),
		);
		const r = full(second, seed);
		expect(r.score.home - r.score.away).toBe(1);
		expect(r.outcome?.players.every((p) => p.state.form === 0)).toBe(true);
	});

	describe("tieBreak home (spain-promotion-relegation p2)", () => {
		const firstLeg = { home: 0, away: 1 };
		const pens = finalOf(null, { firstLeg });
		const home = finalOf(null, { firstLeg, tieBreak: "home" });
		/** Second leg 1:0 after 120', the tie still level. */
		const levelSeed = drawSeed(pens, (r) => r.outcome?.penalties !== undefined);
		const shootoutKinds = ["penalty", "shootoutEnd"];

		it("dwumecz rowny po 120': awansuje gospodarz, bez karnych, reszta meczu bez zmian", () => {
			const base = full(pens, levelSeed);
			const r = full(home, levelSeed);
			expect(r.events.at(-1)).toEqual({
				minute: 120,
				side: "home",
				kind: "tieDecided",
				playerId: null,
			});
			expect(r.events.slice(0, -1)).toEqual(
				base.events.filter((e) => !shootoutKinds.includes(e.kind)),
			);
			expect(r.finished).toBe(true);
			expect(r.score).toEqual(base.score);
			expect(r.stats).toEqual(base.stats);
			expect(r.outcome?.extraTime).toBe(true);
			expect(r.outcome).not.toHaveProperty("penalties");
			// Without a shootout the form follows the match itself (1:0 for the home side).
			for (const p of r.outcome?.players ?? []) {
				expect(Math.sign(p.state.form)).toBe(p.clubId === H.clubId ? 1 : -1);
			}
		});

		it("odczyt przed koncem nie zdradza rozstrzygniecia; pozniejsze minuty bez zmian", () => {
			const r = full(home, levelSeed);
			const before = playLive(home, levelSeed, [], 119);
			expect(before.finished).toBe(false);
			expect(before.outcome).toBeUndefined();
			expect(before).toEqual(playLive(pens, levelSeed, [], 119));
			expect(playLive(home, levelSeed, [], 150)).toEqual(r);
		});

		it("dwumecz rozstrzygniety (w 90' lub dogrywce): jak bez tieBreak", () => {
			let regular = 0;
			let extra = 0;
			for (let seed = 1; seed <= 150; seed++) {
				const base = full(pens, seed);
				if (base.outcome?.penalties) continue;
				if (base.outcome?.extraTime) extra++;
				else regular++;
				const r = full(home, seed);
				expect(r).toEqual(base);
				expect(kinds(r)).not.toContain("tieDecided");
			}
			expect(regular).toBeGreaterThan(0);
			expect(extra).toBeGreaterThan(0);
		});

		it("tieBreak penalties = brak pola", () => {
			for (let seed = 1; seed <= 50; seed++) {
				const s = seed === 1 ? levelSeed : seed;
				expect(
					full(finalOf(null, { firstLeg, tieBreak: "penalties" }), s),
				).toEqual(full(pens, s));
			}
		});

		it("bez dogrywki: rozstrzygniecie zaraz po koncu meczu w 90'", () => {
			const setup = finalOf(null, { extraTime: false, tieBreak: "home" });
			const r = full(
				setup,
				firstSeed((s) => level(at90(AI, s))),
			);
			expect(r.minute).toBe(90);
			expect(kinds(r).slice(-2)).toEqual(["full-time", "tieDecided"]);
			expect(r.outcome).not.toHaveProperty("penalties");
		});

		it("mecz gracza: zmiany do 119', po rozstrzygnieciu matchOver", () => {
			const setup = finalOf("home", { firstLeg, tieBreak: "home" });
			const seed = firstSeed((s) =>
				kinds(full(setup, s)).includes("tieDecided"),
			);
			const tactic = (minute: number): LiveChange => ({
				minute,
				by: "player",
				kind: "tactic",
				formation: "4-3-3",
				style: "balanced",
			});
			expect(validateChange(setup, seed, [], tactic(119))).toEqual({
				ok: true,
			});
			expect(validateChange(setup, seed, [], tactic(120))).toEqual({
				ok: false,
				error: { code: "matchOver" },
			});
			const last = full(setup, seed, [tactic(119)]);
			expect(last.events.at(-1)?.kind).toBe("tieDecided");
		});
	});

	it("rozstrzygniecie w dogrywce: bez karnych, forma wg wyniku", () => {
		const seed = drawSeed(AI, (r) => !level(r));
		const r = full(AI, seed);
		expect(r.events.at(-1)?.kind).toBe("extraTimeEnd");
		expect(r.outcome?.penalties).toBeUndefined();
		const winner = r.score.home > r.score.away ? H.clubId : A.clubId;
		for (const p of r.outcome?.players ?? []) {
			expect(Math.sign(p.state.form)).toBe(p.clubId === winner ? 1 : -1);
		}
	});

	it("odczyt do minuty m jest prefiksem pelnego meczu, takze ze zmianami i po 90'", () => {
		const setup = finalOf("home");
		const changes: LiveChange[] = [
			{
				minute: 30,
				by: "player",
				kind: "tactic",
				formation: "4-3-3",
				style: "attacking",
			},
			sub(60, starter(H, 9), benchAt(H, 0)),
			sub(100, starter(H, 8), benchAt(H, 1)),
		];
		let extraTime = 0;
		for (let seed = 1; seed <= 60; seed++) {
			const all = injuryAutoSubs(setup, seed, changes, 120);
			const r = full(setup, seed, all);
			if (r.minute === 120) extraTime++;
			for (const m of [45, 89, 90, 91, 99, 100, 105, 119, 120]) {
				const part = playLive(setup, seed, all, m);
				expect(part.events).toEqual(r.events.filter((e) => e.minute <= m));
				expect(part.finished).toBe(m >= r.minute);
			}
		}
		expect(extraTime).toBeGreaterThan(5);
	});

	it("dogrywka: ok. 1/3 goli meczu, kartki i kontuzje, najwyzej jedna pierwsza zolta", () => {
		let matches = 0;
		let goals = 0;
		const seen = new Set<string>();
		for (let seed = 1; seed <= 3000; seed++) {
			const r = full(AI, seed);
			const booked = r.events.filter((e) => e.kind === "yellow");
			expect(new Set(booked.map((e) => e.playerId)).size).toBe(booked.length);
			if (r.minute !== 120) continue;
			matches++;
			for (const e of r.events) {
				if (e.minute <= 90) continue;
				seen.add(e.kind);
				if (e.kind === "goal") goals++;
			}
		}
		expect(goals / matches).toBeGreaterThan(0.65);
		expect(goals / matches).toBeLessThan(1.1);
		for (const kind of ["yellow", "second-yellow", "injury", "sub"]) {
			expect(seen).toContain(kind);
		}
	}, 30_000);

	it("bez dogrywki (league-cup p1): remis po 90' to 90 minut i seria karnych", () => {
		const cup = finalOf(null, { extraTime: false });
		expect(endMinuteOf(cup, { home: 1, away: 1 })).toBe(90);
		const seed = firstSeed((s) => level(at90(AI, s)));
		const r = full(cup, seed);
		expect(r.minute).toBe(90);
		expect(r.finished).toBe(true);
		expect(playLive(cup, seed, [], 90)).toEqual(r);
		// Minutes 1-90 as in a league match; the shootout follows the full-time marker.
		const regular = at90(AI, seed).events;
		expect(r.events.slice(0, regular.length)).toEqual(regular);
		expect(regular.at(-1)?.kind).toBe("full-time");
		const rest = r.events.slice(regular.length);
		expect(rest.length).toBeGreaterThanOrEqual(7);
		expect(rest.every((e) => e.minute === 90)).toBe(true);
		expect(rest.slice(0, -1).every((e) => e.kind === "penalty")).toBe(true);
		const shootout = r.outcome?.penalties;
		if (!shootout) throw new Error("no shootout");
		expect(shootout.home).not.toBe(shootout.away);
		expect(rest.at(-1)).toMatchObject({
			kind: "shootoutEnd",
			side: shootout.home > shootout.away ? "home" : "away",
			penalties: shootout,
		});
		expect(kinds(r)).not.toContain("extraTimeStart");
		expect(r.outcome?.extraTime).toBe(false);
		expect(Math.max(...(r.outcome?.players.map((p) => p.minutes) ?? []))).toBe(
			90,
		);
		expect(r.outcome?.players.every((p) => p.state.form === 0)).toBe(true);
		// No change at minute 90: the match is over.
		expect(
			validateChange(cup, seed, [], sub(90, starter(H, 9), benchAt(H, 0))),
		).toEqual({
			ok: false,
			error: { code: "matchOver" },
		});
	});

	it("bez dogrywki: rozstrzygniety po 90' bez karnych, jak mecz ligowy", () => {
		const cup = finalOf(null, { extraTime: false });
		for (let seed = 1; seed <= 60; seed++) {
			const league = at90(AI, seed);
			if (level(league)) continue;
			const r = full(cup, seed);
			expect(r.events).toEqual(league.events);
			expect(r.score).toEqual(league.score);
			expect(r.outcome?.penalties).toBeUndefined();
			expect(r.outcome?.extraTime).toBe(false);
		}
	});

	it("bez dogrywki: odczyt do 120 (playEventsMatch, tlo) jest tym samym meczem co do 90", () => {
		const cup = finalOf(null, { extraTime: false, countYellows: false });
		for (let seed = 1; seed <= 40; seed++) {
			expect(playLive(cup, seed, [], EXTRA_TIME_END)).toEqual(
				playLive(cup, seed, [], 90),
			);
		}
	});

	it("countYellows false: zolta nie zmienia licznika, czerwona i kontuzja jak zawsze", () => {
		const cup = finalOf(null, { extraTime: false, countYellows: false });
		const league = finalOf(null, { extraTime: false });
		let booked = 0;
		for (let seed = 1; seed <= 60; seed++) {
			const a = full(cup, seed);
			const b = full(league, seed);
			expect(a.events).toEqual(b.events);
			for (const [i, p] of (a.outcome?.players ?? []).entries()) {
				const q = b.outcome?.players[i];
				expect(p.state.yellowCount).toBe(0);
				expect(p.state.suspendedFor).toBe(q?.state.suspendedFor ?? -1);
				expect(p.state.injuredFor).toBe(q?.state.injuredFor);
				expect(p.state.fitness).toBe(q?.state.fitness);
				if (p.yellow && p.red !== "second-yellow") {
					booked++;
					expect(q?.state.yellowCount).toBe(1);
				}
			}
		}
		expect(booked).toBeGreaterThan(0);
	});

	it("neutralne boisko: jak model bez przewagi gospodarza", () => {
		const neutral = finalOf(null, { neutral: true });
		const flat: LiveSetup = {
			...AI,
			matchModel: { ...MATCH_MODEL, homeAdvantage: 0 },
		};
		for (let seed = 1; seed <= 30; seed++) {
			expect(full(neutral, seed)).toEqual(full(flat, seed));
		}
	});

	const subsAt = (minutes: number[]) =>
		minutes.map((m, k) => sub(m, starter(H, 1 + k), benchAt(H, k)));

	it("szosta zmiana tylko w dogrywce (91-119)", () => {
		const setup = finalOf("home");
		const five = subsAt([10, 11, 12, 13, 14]);
		const seed = firstSeed(
			(s) => full(setup, s, five, QUIET).minute === EXTRA_TIME_END,
		);
		const sixth = (m: number) => sub(m, starter(H, 7), benchAt(H, 5));
		for (const m of [20, 89, 90]) {
			expect(validateChange(setup, seed, five, sixth(m), QUIET)).toEqual({
				ok: false,
				error: { code: "subsLimit", params: { max: 5 } },
			});
		}
		for (const m of [91, 105, 119]) {
			expect(validateChange(setup, seed, five, sixth(m), QUIET)).toEqual({
				ok: true,
			});
		}
		expect(validateChange(setup, seed, five, sixth(120), QUIET)).toEqual({
			ok: false,
			error: { code: "matchOver" },
		});
		expect(playLive(setup, seed, five, 90, QUIET).subsLeft.home).toBe(0);
		expect(playLive(setup, seed, five, 91, QUIET).subsLeft.home).toBe(1);
		const six = [...five, sixth(95)];
		const r = full(setup, seed, six, QUIET);
		expect(
			r.events.filter((e) => e.kind === "sub" && e.side === "home"),
		).toHaveLength(6);
		expect(r.outcome?.players.find((p) => p.minutes === 25)?.playerId).toBe(
			benchAt(H, 5),
		);
		expect(
			validateChange(
				setup,
				seed,
				six,
				sub(96, starter(H, 8), benchAt(H, 6)),
				QUIET,
			),
		).toEqual({
			ok: false,
			error: { code: "subsLimit", params: { max: 6 } },
		});
	});

	it("mecz pucharowy rozstrzygniety w 90': zmiana od 90' to koniec meczu", () => {
		const setup = finalOf("home");
		const seed = firstSeed((s) => full(setup, s, [], QUIET).minute === 90);
		for (const m of [90, 100, 119, 120]) {
			expect(
				validateChange(
					setup,
					seed,
					[],
					sub(m, starter(H, 9), benchAt(H, 0)),
					QUIET,
				),
			).toEqual({ ok: false, error: { code: "matchOver" } });
		}
	});

	it("w dogrywce zmiana w 90' i pozniej; przejecie przez AI", () => {
		const setup = finalOf("home");
		const seed = firstSeed((s) => full(setup, s, [], QUIET).minute === 120);
		for (const change of [
			sub(90, starter(H, 9), benchAt(H, 0)),
			sub(110, starter(H, 9), benchAt(H, 0)),
			{ minute: 100, by: "ai", kind: "takeover" } as const,
		]) {
			expect(validateChange(setup, seed, [], change, QUIET)).toEqual({
				ok: true,
			});
		}
	});

	const injuries: LiveModel = {
		...QUIET,
		state: { ...QUIET.state, injuryRate: 0.5 },
	};

	it("kontuzja w dogrywce po 5 zmianach: automatyczna szosta zmiana", () => {
		const setup = finalOf("home");
		const five = subsAt([1, 2, 3, 4, 5]);
		const injuryIn = (r: LiveResult) =>
			r.events.find(
				(e) =>
					e.kind === "injury" &&
					e.side === "home" &&
					e.minute > 90 &&
					e.minute < 119,
			);
		const seed = firstSeed((s) => {
			const r = full(setup, s, five, injuries);
			return r.minute === 120 && injuryIn(r) !== undefined;
		});
		const injury = injuryIn(full(setup, seed, five, injuries));
		const changes = injuryAutoSubs(setup, seed, five, 120, injuries);
		expect(changes.slice(five.length)).toEqual([
			expect.objectContaining({
				minute: injury?.minute,
				by: "ai",
				kind: "sub",
				out: injury?.playerId,
			}),
		]);
	});

	it("kontuzja w 90': zmiana automatyczna tylko, gdy mecz idzie dalej", () => {
		const setup = finalOf("home");
		const injured90 = (s: number) =>
			full(setup, s, [], injuries).events.some(
				(e) => e.kind === "injury" && e.side === "home" && e.minute === 90,
			);
		for (const end of [90, 120]) {
			// Without earlier home injuries the user still has subs at 90'.
			const seed = firstSeed((s) => {
				if (!injured90(s)) return false;
				const changes = injuryAutoSubs(setup, s, [], 120, injuries);
				const r = full(setup, s, changes, injuries);
				const before = r.events.filter(
					(e) => e.kind === "injury" && e.side === "home" && e.minute < 90,
				);
				return r.minute === end && before.length < 5;
			});
			const changes = injuryAutoSubs(setup, seed, [], 120, injuries);
			expect(changes.some((c) => c.minute === 90)).toBe(end === 120);
			expect(changes.every((c) => c.minute < end)).toBe(true);
		}
	});
});
