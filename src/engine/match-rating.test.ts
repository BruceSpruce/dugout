import { describe, expect, it } from "vitest";
import { flatValues } from "./__fixtures__/attribute-values";
import type { PlayerAttributes, Position } from "./attributes";
import {
	aiLiveTeam,
	EXTRA_TIME_END,
	LIVE_MODEL,
	type LiveChange,
	type LiveModel,
	type LiveResult,
	type LiveSetup,
	type LiveTeam,
	playLive,
} from "./live-match";
import {
	MATCH_STAT_KEYS,
	newCounters,
	type PlayerMatchStats,
	statsOf,
} from "./match-events";
import { matchRating, RATING_MODEL } from "./match-rating";
import { createRng } from "./rng";
import { DEFAULT_TACTIC } from "./tactics";

const POSITIONS: Position[] = [
	"Goalkeeper",
	"Defender",
	"Midfielder",
	"Attacker",
];

const stats = (over: Partial<PlayerMatchStats> = {}): PlayerMatchStats => ({
	...statsOf(newCounters()),
	...over,
});

const rate = (
	over: Partial<PlayerMatchStats> = {},
	input: Partial<Parameters<typeof matchRating>[0]> = {},
) =>
	matchRating({
		stats: stats(over),
		position: "Midfielder",
		regularMinutes: 90,
		result: null,
		conceded: 1,
		...input,
	});

describe("matchRating", () => {
	it("bez zagran 6.0, na kazdej pozycji", () => {
		for (const position of POSITIONS) expect(rate({}, { position })).toBe(6);
	});

	it("ponizej 10 minut null, od rowno 10 ocena", () => {
		expect(rate({ goals: 1 }, { regularMinutes: 0 })).toBeNull();
		expect(rate({ goals: 1 }, { regularMinutes: 9 })).toBeNull();
		expect(rate({ goals: 1 }, { regularMinutes: 10 })).not.toBeNull();
		expect(rate({ goals: 1 }, { regularMinutes: 11 })).not.toBeNull();
	});

	it("zakres 3.0-10.0", () => {
		expect(rate({ goals: 9 }, { result: "win" })).toBe(10);
		expect(rate({ errors: 9, red: 1 }, { result: "loss" })).toBe(3);
	});

	it("znaki wag na kazdej pozycji", () => {
		const { weights } = RATING_MODEL;
		const negative = [
			"passLost",
			"duelLost",
			"conceded",
			"error",
			"foul",
			"yellow",
			"red",
			"penaltyMissed",
		];
		for (const [key, byPosition] of Object.entries(weights)) {
			for (const position of POSITIONS) {
				const w = byPosition[position];
				if (negative.includes(key)) expect(w, key).toBeLessThan(0);
				else if (key === "cleanSheet") expect(w).toBeGreaterThanOrEqual(0);
				else expect(w, key).toBeGreaterThan(0);
			}
		}
	});

	it("zwyciestwo i czyste konto tylko przy znanym wyniku, czyste konto wg minut", () => {
		const gk = { position: "Goalkeeper" } as const;
		expect(rate({}, { ...gk, conceded: 0 })).toBe(6);
		const won = rate({}, { ...gk, result: "win", conceded: 1 });
		expect(won).toBeGreaterThan(6);
		expect(rate({}, { ...gk, result: "win", conceded: 0 })).toBeGreaterThan(
			won ?? 10,
		);
		expect(rate({}, { ...gk, result: "draw", conceded: 1 })).toBe(6);
		expect(rate({}, { ...gk, result: "loss", conceded: 1 })).toBe(6);
		expect(
			rate({}, { ...gk, result: "draw", conceded: 0, regularMinutes: 10 }),
		).toBeLessThan(rate({}, { ...gk, result: "draw", conceded: 0 }) ?? 0);
	});

	/** One more of each good thing, with the counters that go with it. */
	const better: Partial<PlayerMatchStats>[] = [
		{ goals: 1, shots: 1, shotsOn: 1 },
		{ assists: 1, keyPasses: 1, passes: 1, passesOk: 1 },
		{ keyPasses: 1 },
		{ passes: 1, passesOk: 1 },
		{ passesOk: 1 },
		{ tackles: 1, duels: 1, duelsWon: 1 },
		{ interceptions: 1 },
		{ blocks: 1 },
		{ duelsWon: 1 },
		{ duels: 1, duelsWon: 1 },
		{ dribbles: 1, dribblesOk: 1 },
		{ saves: 1 },
	];
	const worse: Partial<PlayerMatchStats>[] = [
		{ passes: 1 },
		{ duels: 1 },
		{ conceded: 1 },
		{ errors: 1 },
		{ fouls: 1, duels: 1 },
		{ yellow: 1 },
		{ red: 1 },
		{ penaltiesMissed: 1, shots: 1 },
	];

	it("lepsze statystyki nigdy nie obnizaja oceny, gorsze nigdy nie podnosza; krok 0.1", () => {
		const rng = createRng(5);
		const int = (max: number) => Math.floor(rng() * (max + 1));
		const plus = (s: PlayerMatchStats, d: Partial<PlayerMatchStats>) => {
			const out = { ...s };
			for (const key of MATCH_STAT_KEYS) out[key] += d[key] ?? 0;
			return out;
		};
		for (let i = 0; i < 2000; i++) {
			const passes = int(80) + 1;
			const duels = int(20) + 1;
			const dribbles = int(6);
			const base = stats({
				goals: int(2),
				assists: int(1),
				keyPasses: int(4),
				passes,
				passesOk: int(passes - 1),
				tackles: int(5),
				interceptions: int(4),
				blocks: int(3),
				duels,
				duelsWon: int(duels - 1),
				dribbles,
				dribblesOk: int(dribbles),
				fouls: int(4),
				saves: int(6),
				conceded: int(4),
				errors: int(1),
				penaltiesMissed: int(1),
				yellow: int(1),
				red: int(10) === 0 ? 1 : 0,
			});
			const position = POSITIONS[int(3)] ?? "Defender";
			const input = {
				position,
				result: (["win", "draw", "loss", null] as const)[int(3)] ?? null,
				conceded: int(1),
				regularMinutes: 10 + int(80),
			};
			const r = rate(base, input) ?? 0;
			expect(r).toBeGreaterThanOrEqual(RATING_MODEL.min);
			expect(r).toBeLessThanOrEqual(RATING_MODEL.max);
			expect(r).toBe(Number(r.toFixed(1)));
			for (const d of better) {
				expect(rate(plus(base, d), input)).toBeGreaterThanOrEqual(r);
			}
			for (const d of worse) {
				expect(rate(plus(base, d), input)).toBeLessThanOrEqual(r);
			}
		}
	});
});

// --- live ---------------------------------------------------------------------------------------

let nextId = 1;
const squad = (clubId: number, base: number): PlayerAttributes[] =>
	(
		[
			["Goalkeeper", 2],
			["Defender", 7],
			["Midfielder", 7],
			["Attacker", 4],
		] as [Position, number][]
	).flatMap(([position, count]) =>
		Array.from({ length: count }, (_, i) => ({
			playerId: nextId++,
			name: "P",
			clubId,
			position,
			minutes: 2000,
			attack: 50,
			creativity: 50,
			defense: 50,
			goalkeeping: 50,
			discipline: 50,
			overall: base - i,
			values: flatValues(),
			heightCm: null,
		})),
	);

const H: LiveTeam = aiLiveTeam(1, squad(1, 66), DEFAULT_TACTIC);
const A: LiveTeam = aiLiveTeam(2, squad(2, 65), DEFAULT_TACTIC);
const SETUP: LiveSetup = {
	round: 1,
	userSide: "home",
	home: H,
	away: A,
	states: {},
};
/** No cards and injuries: a managed side changes only on demand. */
const CALM: LiveModel = {
	...LIVE_MODEL,
	state: { ...LIVE_MODEL.state, yellowBase: 0, redBase: 0, injuryRate: 0 },
};
const OUT = H.eleven[9]?.playerId ?? 0;
const IN = H.bench.find((p) => p.position !== "Goalkeeper")?.playerId ?? 0;
const subAt = (minute: number): LiveChange => ({
	minute,
	by: "player",
	kind: "sub",
	out: OUT,
	in: IN,
});
const live = (
	seed: number,
	changes: LiveChange[],
	upto: number,
	setup: LiveSetup = SETUP,
): LiveResult => playLive(setup, seed, changes, upto, CALM);

describe("oceny w meczu na zywo", () => {
	it("przed 10. minuta null, od 10. ocena kazdego na boisku", () => {
		const at0 = Object.values(live(1, [], 0).ratings);
		expect(at0).toHaveLength(22);
		expect(at0.every((r) => r === null)).toBe(true);
		const at9 = Object.values(live(1, [], 9).ratings);
		expect(at9.every((r) => r === null)).toBe(true);
		const at10 = Object.values(live(1, [], 10).ratings);
		expect(at10.every((r) => r !== null)).toBe(true);
	});

	it("zmiennik: zejscie po 9 minutach null, po 10 ocena; wejscie na 9 minut null, na 10 ocena", () => {
		const early = live(2, [subAt(9)], 90);
		expect(early.ratings[OUT]).toBeNull();
		expect(early.outcome?.players.find((p) => p.playerId === OUT)?.rating).toBe(
			null,
		);
		expect(live(2, [subAt(10)], 90).ratings[OUT]).not.toBeNull();
		expect(live(2, [subAt(81)], 90).ratings[IN]).toBeNull();
		expect(live(2, [subAt(80)], 90).ratings[IN]).not.toBeNull();
	});

	it("minuty dogrywki nie licza sie do progu", () => {
		const setup: LiveSetup = { ...SETUP, knockout: {} };
		let checked = 0;
		for (let seed = 1; seed <= 60; seed++) {
			if (live(seed, [], EXTRA_TIME_END, setup).minute !== EXTRA_TIME_END)
				continue;
			const r = live(seed, [subAt(85)], EXTRA_TIME_END, setup);
			if (r.minute !== EXTRA_TIME_END) continue;
			const p = r.outcome?.players.find((x) => x.playerId === IN);
			expect(p?.minutes).toBe(35);
			expect(p?.rating).toBeNull();
			checked++;
		}
		expect(checked).toBeGreaterThan(5);
	});

	it("ocena w minucie m nie zalezy od tego, co pozniej: zmiany, koniec meczu, dogrywka", () => {
		const changes: LiveChange[] = [
			subAt(60),
			{
				minute: 60,
				by: "player",
				kind: "tactic",
				formation: "4-3-3",
				style: "attacking",
			},
		];
		let moved = 0;
		for (let seed = 1; seed <= 40; seed++) {
			for (const m of [15, 45, 59]) {
				const part = live(seed, [], m);
				expect(live(seed, changes, m).ratings).toEqual(part.ratings);
				expect(live(seed, [], m, { ...SETUP, knockout: {} }).ratings).toEqual(
					part.ratings,
				);
			}
			const a = live(seed, [], 45).ratings;
			const b = live(seed, [], 60).ratings;
			moved += Object.keys(a).filter(
				(id) => a[Number(id)] !== b[Number(id)],
			).length;
			// Substituted at 60: his rating stands until the result comes in.
			const off = live(seed, changes, 61).ratings[OUT];
			expect(off).not.toBeNull();
			expect(live(seed, changes, 75).ratings[OUT]).toBe(off);
			expect(live(seed, changes, 89).ratings[OUT]).toBe(off);
		}
		expect(moved).toBeGreaterThan(100);
	});

	it("czesc za wynik dopiero na koncu; oceny jak w outcome", () => {
		let bonus = 0;
		let cleanSheets = 0;
		for (let seed = 1; seed <= 60; seed++) {
			const full = live(seed, [subAt(60)], 90);
			const players = full.outcome?.players ?? [];
			for (const p of players) expect(full.ratings[p.playerId]).toBe(p.rating);
			const of = (id: number, result: "win" | null, conceded: number) =>
				matchRating({
					stats: full.stats.players[id] ?? stats(),
					position:
						H.eleven.find((p) => p?.playerId === id)?.position ?? "Attacker",
					regularMinutes: id === OUT ? 60 : 90,
					result,
					conceded,
				});
			const { home, away } = full.score;
			// Off since 60: his statistics stand, only the result is added at the end.
			const before = live(seed, [subAt(60)], 89).ratings[OUT];
			expect(before).toBe(of(OUT, null, 9));
			if (home > away) {
				const conceded = full.events.filter(
					(e) => e.kind === "goal" && e.side === "away" && e.minute <= 60,
				).length;
				expect(full.ratings[OUT]).toBe(of(OUT, "win", conceded));
				expect(full.ratings[OUT]).toBeGreaterThan(before ?? 10);
				bonus++;
				const keeper = H.eleven[0]?.playerId ?? 0;
				if (away === 0) {
					expect(full.ratings[keeper]).toBe(of(keeper, "win", 0));
					cleanSheets++;
				}
			} else if (home < away && away > 0) {
				const concededBefore = full.events.some(
					(e) => e.kind === "goal" && e.side === "away" && e.minute <= 60,
				);
				if (concededBefore) expect(full.ratings[OUT]).toBe(before);
			}
		}
		expect(bonus).toBeGreaterThan(5);
		expect(cleanSheets).toBeGreaterThan(1);
	});
});
