import { describe, expect, it } from "vitest";
import { flatValues } from "./__fixtures__/attribute-values";
import type {
	PlayerAttributes,
	PlayerAttributeValues,
	Position,
} from "./attributes";
import {
	aiLiveTeam,
	deriveSeed,
	EXTRA_TIME_END,
	type LiveChange,
	type LiveResult,
	type LiveSetup,
	type LiveTeam,
	playLive,
} from "./live-match";
import {
	type EventSide,
	eventSide,
	MATCH_EVENT_MODEL,
	MATCH_STAT_KEYS,
	type MatchEventModel,
	type MinuteEvent,
	newCounters,
	type PlayerMatchStats,
	playMinute,
	refreshSkills,
	statsOf,
} from "./match-events";
import { createRng, gaussian } from "./rng";
import { DEFAULT_TACTIC, FORMATIONS, type Role } from "./tactics";

const clamp = (x: number) => Math.min(99.9, Math.max(1, x));

const player = (
	playerId: number,
	position: Position,
	overall: number,
	values: PlayerAttributeValues,
): PlayerAttributes => ({
	playerId,
	name: `P${playerId}`,
	clubId: 1,
	position,
	minutes: 2000,
	attack: 50,
	creativity: 50,
	defense: 50,
	goalkeeping: 50,
	discipline: 50,
	overall,
	values,
	heightCm: null,
});

// --- one minute -------------------------------------------------------------------------------

const POSITION: Record<Role, Position> = {
	GK: "Goalkeeper",
	DEF: "Defender",
	DM: "Midfielder",
	CM: "Midfielder",
	AM: "Midfielder",
	ST: "Attacker",
};

/** A 4-4-2; `values` per slot index (default: 50 in everything), `keep` picks the filled slots. */
const sideOf = (
	firstId: number,
	values: (i: number) => PlayerAttributeValues = () => flatValues(),
	keep: (i: number) => boolean = () => true,
	model: MatchEventModel = MATCH_EVENT_MODEL,
): EventSide => {
	const side = eventSide(
		FORMATIONS["4-4-2"].flatMap((role, i) =>
			keep(i)
				? [
						{
							role,
							player: player(firstId + i, POSITION[role], 60, values(i)),
							stats: newCounters(),
						},
					]
				: [],
		),
		model,
	);
	refreshSkills(side);
	return side;
};

/** `minutes` independent minutes at 0:0 and λ of both sides. */
const minutesOf = (
	home: EventSide,
	away: EventSide,
	minutes: number,
	lambda = 1.4,
	model: MatchEventModel = MATCH_EVENT_MODEL,
): MinuteEvent[] => {
	const events: MinuteEvent[] = [];
	for (let i = 0; i < minutes; i++) {
		events.push(
			...playMinute(
				createRng(deriveSeed(1, i)),
				{ side: home, lambda, goals: 0 },
				{ side: away, lambda, goals: 0 },
				model,
			),
		);
	}
	return events;
};

const statsAt = (side: EventSide, i: number): PlayerMatchStats => {
	const slot = side.slots[i];
	if (!slot) throw new Error("empty slot");
	return statsOf(slot.stats);
};

describe("playMinute", () => {
	it("ten sam strumien daje te same zdarzenia i liczniki", () => {
		const play = () => {
			const home = sideOf(1);
			const away = sideOf(101);
			const events = minutesOf(home, away, 500);
			return {
				events,
				stats: [...home.slots, ...away.slots].map((s) => statsOf(s.stats)),
			};
		};
		expect(play()).toEqual(play());
		expect(play().events.length).toBeGreaterThan(50);
	});

	it("gole na 90 minut rowne λ (przy remisie, bez goalScale), takze przy λ 0,3 i 6", () => {
		for (const lambda of [0.3, 1.4, 6]) {
			const model = { ...MATCH_EVENT_MODEL, goalScale: 1 };
			const minutes = 120_000;
			const events = minutesOf(sideOf(1), sideOf(101), minutes, lambda, model);
			const goals = events.filter((e) => e.kind === "goal").length;
			const perSide = (goals * 90) / minutes / 2;
			expect(Math.abs(perSide / lambda - 1)).toBeLessThan(0.04);
		}
	}, 30_000);

	it("ogolna sila jedenastki nie liczy sie drugi raz: wszystkie atrybuty wyzsze = te same gole", () => {
		const events = minutesOf(sideOf(1), sideOf(101), 4000);
		const stronger = minutesOf(
			sideOf(1, () => flatValues(80)),
			sideOf(101),
			4000,
		);
		const open = (list: MinuteEvent[]) =>
			list
				.filter((e) => e.kind === "goal" && !e.penalty)
				.map((e) => [e.side, e.playerId]);
		expect(open(stronger)).toEqual(open(events));
	});

	it("prowadzacy strzela mniej, przegrywajacy wiecej", () => {
		const goalsAt = (goals: number) => {
			let n = 0;
			const home = sideOf(1);
			const away = sideOf(101);
			for (let i = 0; i < 40_000; i++) {
				for (const e of playMinute(
					createRng(deriveSeed(2, i)),
					{ side: home, lambda: 1.4, goals },
					{ side: away, lambda: 1.4, goals: 1 },
				)) {
					if (e.kind === "goal" && e.side === "home") n++;
				}
			}
			return n;
		};
		expect(goalsAt(2)).toBeLessThan(goalsAt(1));
		expect(goalsAt(0)).toBeGreaterThan(goalsAt(1));
	}, 30_000);

	it("atrybuty wzgledem wlasnej jedenastki: podania, drybling, odbior, wykonczenie", () => {
		const better = (id: keyof PlayerAttributeValues, slots: number[]) =>
			sideOf(1, (i) => ({
				...flatValues(),
				...(slots.includes(i) ? { [id]: 90 } : {}),
			}));
		const ratio = (
			id: keyof PlayerAttributeValues,
			slots: [number, number],
			ok: keyof PlayerMatchStats,
			all: keyof PlayerMatchStats,
		) => {
			const side = better(id, [slots[0]]);
			minutesOf(side, sideOf(101), 40_000);
			const of = (i: number) => {
				const s = statsAt(side, i);
				return s[ok] / s[all];
			};
			return of(slots[0]) / of(slots[1]);
		};
		// Central midfielders 5 and 6, strikers 9 and 10: only the first of each has the attribute.
		expect(ratio("passing", [5, 6], "passesOk", "passes")).toBeGreaterThan(
			1.03,
		);
		expect(
			ratio("dribbling", [5, 6], "dribblesOk", "dribbles"),
		).toBeGreaterThan(1.1);
		expect(ratio("finishing", [9, 10], "goals", "shots")).toBeGreaterThan(1.15);
		expect(ratio("tackling", [5, 6], "tackles", "passes")).toBeGreaterThan(1.2);
	}, 30_000);

	it("karny: wykonuje najlepszy w penalties, bez asysty, nie trafiony = penaltiesMissed", () => {
		const model = { ...MATCH_EVENT_MODEL, penaltiesPer90: 9 };
		const home = sideOf(1, (i) => ({
			...flatValues(),
			penalties: i === 3 ? 90 : 50,
		}));
		const events = minutesOf(home, sideOf(101), 4000, 2, model).filter(
			(e) => e.side === "home" && e.penalty,
		);
		expect(events.length).toBeGreaterThan(20);
		expect(new Set(events.map((e) => e.playerId))).toEqual(new Set([4]));
		expect(events.some((e) => e.kind === "goal")).toBe(true);
		for (const e of events) {
			if (e.kind === "goal") expect(e.assistPlayerId).toBeNull();
			else expect(["saved", "off"]).toContain(e.outcome);
		}
		expect(statsAt(home, 3).penaltiesMissed).toBe(
			events.filter((e) => e.kind === "shot").length,
		);
		// The keeper's penaltySaving counts.
		const scoredAgainst = (penaltySaving: number) =>
			minutesOf(
				sideOf(1),
				sideOf(101, (i) => ({
					...flatValues(),
					...(i === 0 ? { penaltySaving } : {}),
				})),
				20_000,
				2,
				model,
			).filter((e) => e.side === "home" && e.penalty && e.kind === "goal")
				.length;
		expect(scoredAgainst(95)).toBeLessThan(scoredAgainst(5));
	});

	it("okolo 0,25 karnego na mecz", () => {
		const events = minutesOf(sideOf(1), sideOf(101), 180_000);
		const perMatch = events.filter((e) => e.penalty).length / 2000;
		expect(perMatch).toBeGreaterThan(0.2);
		expect(perMatch).toBeLessThan(0.3);
	}, 30_000);

	it("niepelne druzyny: bez graczy, sam bramkarz, bez bramkarza", () => {
		const none = sideOf(1, undefined, () => false);
		const alone = sideOf(1, undefined, (i) => i === 0);
		const noKeeper = sideOf(1, undefined, (i) => i > 0);
		for (const side of [none, alone, noKeeper]) {
			const events = minutesOf(side, sideOf(101), 3000);
			const own = events.filter((e) => e.side === "home" && e.kind !== "error");
			expect(own.length > 0).toBe(side === noKeeper);
			expect(events.some((e) => e.side === "away" && e.kind === "goal")).toBe(
				true,
			);
			expect(minutesOf(side, side, 200).length >= 0).toBe(true);
		}
		const saved = minutesOf(sideOf(101), noKeeper, 3000).filter(
			(e) => e.side === "home" && e.outcome === "saved",
		);
		expect(saved).toHaveLength(0);
	});
});

// --- whole match ------------------------------------------------------------------------------

const rng = createRng(5);
const teamOf = (clubId: number, base: number): LiveTeam => {
	const spec: [Position, number, number][] = [
		["Goalkeeper", 2, -2],
		["Defender", 7, -2],
		["Midfielder", 7, 0],
		["Attacker", 4, 4],
	];
	let id = clubId * 100;
	return aiLiveTeam(
		clubId,
		spec.flatMap(([position, n, offset]) =>
			Array.from({ length: n }, () => {
				const values = flatValues();
				for (const key of Object.keys(values) as (keyof typeof values)[]) {
					values[key] = clamp(50 + 18 * gaussian(rng));
				}
				return player(
					id++,
					position,
					base + offset + 3 * gaussian(rng),
					values,
				);
			}),
		),
		DEFAULT_TACTIC,
	);
};
const H = teamOf(1, 66);
const A = teamOf(2, 65);
const SETUP: LiveSetup = {
	round: 1,
	userSide: "home",
	home: H,
	away: A,
	states: {},
};
const AI: LiveSetup = { ...SETUP, userSide: null };
const ids = (t: LiveTeam) =>
	[...t.eleven, ...t.bench].flatMap((p) => (p ? [p.playerId] : []));
const sumOf = (
	r: LiveResult,
	playerIds: number[],
	key: keyof PlayerMatchStats,
) => playerIds.reduce((s, id) => s + (r.stats.players[id]?.[key] ?? 0), 0);
const count = (
	r: LiveResult,
	side: "home" | "away",
	pred: (e: LiveResult["events"][number]) => boolean,
) => r.events.filter((e) => e.side === side && pred(e)).length;

describe("statystyki meczu", () => {
	it("przed meczem same zera, tylko wyjsciowe jedenastki", () => {
		const r = playLive(SETUP, 1, [], 0);
		expect(Object.keys(r.stats.players)).toHaveLength(22);
		for (const s of [
			r.stats.home,
			r.stats.away,
			...Object.values(r.stats.players),
		]) {
			expect(Object.keys(s)).toEqual(MATCH_STAT_KEYS);
			expect(Object.values(s).every((v) => v === 0)).toBe(true);
		}
		expect(r.score).toEqual({ home: 0, away: 0 });
	});

	it("wynik, zdarzenia i liczniki zgadzaja sie ze soba (300 meczow, takze dogrywki)", () => {
		const seen = { assists: 0, errors: 0, penalties: 0, extra: 0 };
		for (let seed = 1; seed <= 300; seed++) {
			const r = playLive({ ...AI, knockout: {} }, seed, [], EXTRA_TIME_END);
			if (r.minute === EXTRA_TIME_END) seen.extra++;
			for (const [side, own, other] of [
				["home", H, A],
				["away", A, H],
			] as const) {
				const s = r.stats[side];
				const opp = r.stats[side === "home" ? "away" : "home"];
				for (const key of MATCH_STAT_KEYS) {
					expect(sumOf(r, ids(own), key)).toBe(s[key]);
				}
				const goals = count(r, side, (e) => e.kind === "goal");
				expect(s.goals).toBe(goals);
				expect(r.score[side]).toBe(goals);
				// A goal into an empty goal (keeper off, no sub left) is nobody's conceded goal.
				const goalSlot = r.onPitch[side === "home" ? "away" : "home"][0];
				if (goalSlot?.playerId !== null) expect(opp.conceded).toBe(goals);
				else expect(opp.conceded).toBeLessThanOrEqual(goals);
				expect(s.shots).toBe(goals + count(r, side, (e) => e.kind === "shot"));
				expect(s.shotsOn).toBe(goals + opp.saves);
				expect(opp.saves).toBe(count(r, side, (e) => e.outcome === "saved"));
				expect(opp.blocks).toBeGreaterThanOrEqual(
					count(r, side, (e) => e.outcome === "blocked"),
				);
				expect(s.assists).toBe(
					count(r, side, (e) => e.kind === "goal" && !!e.assistPlayerId),
				);
				expect(s.keyPasses).toBeGreaterThanOrEqual(s.assists);
				expect(s.passesOk).toBeLessThanOrEqual(s.passes);
				expect(s.dribblesOk).toBeLessThanOrEqual(s.dribbles);
				expect(s.duels).toBe(opp.duels);
				expect(s.duelsWon + opp.duelsWon).toBe(s.duels);
				expect(s.fouls).toBe(opp.fouled);
				expect(s.errors).toBe(count(r, side, (e) => e.kind === "error"));
				expect(s.penaltiesMissed).toBe(
					count(r, side, (e) => e.kind === "shot" && !!e.penalty),
				);
				const yellows = count(r, side, (e) => e.kind === "yellow");
				const reds = count(
					r,
					side,
					(e) => e.kind === "red" || e.kind === "second-yellow",
				);
				expect(s.yellow).toBe(yellows);
				expect(s.red).toBe(reds);
				// Every card counts a foul.
				expect(s.fouls).toBeGreaterThanOrEqual(yellows + reds);
				for (const [i, e] of r.events.entries()) {
					if (e.side !== side) continue;
					if (e.kind === "goal") {
						expect(ids(own)).toContain(e.playerId);
						if (e.assistPlayerId !== null) {
							seen.assists++;
							expect(e.assistPlayerId).not.toBe(e.playerId);
							expect(ids(own)).toContain(e.assistPlayerId);
						}
						if (e.penalty) seen.penalties++;
					}
					if (e.kind === "error") {
						seen.errors++;
						// The goal of the other side follows, without an assist.
						expect(r.events[i + 1]).toMatchObject({
							minute: e.minute,
							kind: "goal",
							assistPlayerId: null,
						});
						expect(ids(other)).toContain(r.events[i + 1]?.playerId);
					}
				}
			}
		}
		expect(seen.assists).toBeGreaterThan(300);
		for (const n of Object.values(seen)) expect(n).toBeGreaterThan(5);
	});

	it("outcome: statystyki graczy, ktorzy grali, jak w LiveResult", () => {
		const r = playLive(AI, 3, [], 90);
		expect(r.outcome?.players.length).toBeGreaterThan(21);
		for (const p of r.outcome?.players ?? []) {
			expect(p.stats).toEqual(r.stats.players[p.playerId]);
		}
	});

	it("statystyki do minuty m nie zaleza od zmian w m i pozniej, rosna z minutami", () => {
		const out = H.eleven[9]?.playerId ?? 0;
		const inId = H.bench[0]?.playerId ?? 0;
		const changes: LiveChange[] = [
			{ minute: 60, by: "player", kind: "sub", out, in: inId },
			{
				minute: 60,
				by: "player",
				kind: "tactic",
				formation: "4-3-3",
				style: "attacking",
			},
		];
		for (let seed = 1; seed <= 40; seed++) {
			const full = playLive(SETUP, seed, [], 90);
			let before: PlayerMatchStats | undefined;
			for (const m of [15, 45, 60]) {
				const part = playLive(SETUP, seed, [], m);
				const shots = full.events.filter(
					(e) => e.minute <= m && (e.kind === "shot" || e.kind === "goal"),
				);
				expect(part.stats.home.shots + part.stats.away.shots).toBe(
					shots.length,
				);
				const changed = playLive(SETUP, seed, changes, m);
				expect(changed.stats.away).toEqual(part.stats.away);
				expect(changed.stats.home).toEqual(part.stats.home);
				if (before) {
					for (const key of MATCH_STAT_KEYS) {
						expect(part.stats.home[key]).toBeGreaterThanOrEqual(before[key]);
					}
				}
				before = part.stats.home;
			}
			const changed = playLive(SETUP, seed, changes, 90);
			expect(changed.stats).not.toEqual(full.stats);
		}
	});

	it("minuty 1-90 meczu pucharowego: te same statystyki co w ligowym", () => {
		for (let seed = 1; seed <= 40; seed++) {
			const league = playLive(AI, seed, [], 89);
			const cup = playLive({ ...AI, knockout: {} }, seed, [], 89);
			expect(cup.stats).toEqual(league.stats);
		}
	});

	it("typowy mecz: srednie statystyki w ±25% od Premier League 2024", () => {
		const N = 600;
		const target: Partial<PlayerMatchStats> = {
			shots: 19.6,
			shotsOn: 9.7,
			passes: 926,
			keyPasses: 21,
			tackles: 37,
			interceptions: 16.5,
			blocks: 7.6,
			duels: 207,
			dribbles: 34.6,
			dribblesOk: 16.9,
			fouls: 23.2,
			saves: 6.3,
			assists: 2.3,
		};
		const sum = newCounters();
		for (let i = 0; i < N; i++) {
			const r = playLive(AI, deriveSeed(8, i), [], 90);
			for (const [k, key] of MATCH_STAT_KEYS.entries()) {
				sum[k] = (sum[k] ?? 0) + r.stats.home[key] + r.stats.away[key];
			}
		}
		const total = statsOf(sum);
		for (const [key, value] of Object.entries(target)) {
			const mean = total[key as keyof PlayerMatchStats] / N;
			expect(Math.abs(mean / value - 1), key).toBeLessThan(0.25);
		}
	});
});
