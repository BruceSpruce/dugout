import { describe, expect, it } from "vitest";
import { flatValues } from "./__fixtures__/attribute-values";
import type { PlayerAttributes } from "./attributes";
import {
	applyLiveOutcome,
	beforeRound,
	effectiveOverall,
	eventProbabilities,
	fitnessShare,
	freshState,
	injuryChance,
	injuryHazard,
	isAvailable,
	liveFitness,
	matchEvents,
	STATE_MODEL,
	updateForm,
	yellowBan,
} from "./player-state";
import { createRng, type Rng } from "./rng";

const player = (discipline: number, overall = 60): PlayerAttributes => ({
	playerId: 1,
	name: "P",
	clubId: 1,
	position: "Midfielder",
	minutes: 2000,
	attack: 50,
	creativity: 50,
	defense: 50,
	goalkeeping: 0,
	discipline,
	overall,
	values: flatValues(),
	heightCm: null,
});

/** Rng returning the given values in order for the 6 draws of one match. */
const scripted = (values: number[]): Rng => {
	let i = 0;
	return () => values[i++] ?? 0.99;
};

// [yellow, second yellow, straight red, injury, duration bucket, duration uniform]
const YELLOW = [0, 0.99, 0.99, 0.99, 0, 0];
const SECOND_YELLOW = [0, 0, 0.99, 0.99, 0, 0];
const STRAIGHT = [0.99, 0.99, 0, 0.99, 0, 0];

describe("pauzy za kartki (PL)", () => {
	const yellowAt = (count: number, round: number) =>
		matchEvents(
			player(50),
			{ ...freshState(), yellowCount: count },
			round,
			scripted(YELLOW),
		);

	it("5. zolta w kolejce 19 daje 1 mecz, w kolejce 20 nic", () => {
		expect(yellowAt(4, 19).banned).toBe(1);
		expect(yellowAt(4, 19).state.suspendedFor).toBe(1);
		expect(yellowAt(4, 20).banned).toBe(0);
	});

	it("10. zolta w kolejce 32 daje 2 mecze, w 33 nic", () => {
		expect(yellowAt(9, 32).banned).toBe(2);
		expect(yellowAt(9, 33).banned).toBe(0);
	});

	it("15. zolta daje 3 mecze o kazdej porze", () => {
		expect(yellowAt(14, 38).banned).toBe(3);
	});

	it("czerwona bezposrednia daje 3 mecze", () => {
		const r = matchEvents(player(50), freshState(), 10, scripted(STRAIGHT));
		expect(r.red).toBe("straight");
		expect(r.banned).toBe(3);
		expect(r.yellow).toBe(false);
		expect(r.state.suspendedFor).toBe(3);
	});

	it("druga zolta daje 1 mecz i nie zwieksza yellowCount", () => {
		const r = matchEvents(
			player(50),
			{ ...freshState(), yellowCount: 4 },
			10,
			scripted(SECOND_YELLOW),
		);
		expect(r.yellow).toBe(true);
		expect(r.red).toBe("second-yellow");
		expect(r.banned).toBe(1);
		expect(r.state.yellowCount).toBe(4);
	});

	it("pauzy sie sumuja", () => {
		const r = matchEvents(
			player(50),
			{ ...freshState(), yellowCount: 4, suspendedFor: 2 },
			10,
			scripted([0, 0.99, 0, 0.99, 0, 0]),
		);
		expect(r.red).toBe("straight");
		expect(r.banned).toBe(4);
		expect(r.state.suspendedFor).toBe(6);
	});
});

describe("progi pauz skalowane liczba kolejek", () => {
	const yellowAt = (count: number, round: number, totalRounds?: number) =>
		matchEvents(
			player(50),
			{ ...freshState(), yellowCount: count },
			round,
			scripted(YELLOW),
			STATE_MODEL,
			totalRounds,
		).banned;
	const liveAt = (count: number, round: number, totalRounds: number) =>
		applyLiveOutcome(
			{ ...freshState(), yellowCount: count },
			{ yellow: true, red: "none", injured: 0, minutes: 90 },
			round,
			STATE_MODEL,
			totalRounds,
		).suspendedFor;

	it("38 kolejek: 19/32 jak dotad (domyslnie 38)", () => {
		expect(yellowAt(4, 19, 38)).toBe(1);
		expect(yellowAt(4, 20, 38)).toBe(0);
		expect(yellowAt(9, 32, 38)).toBe(2);
		expect(yellowAt(9, 33, 38)).toBe(0);
		for (const [count, round] of [
			[4, 19],
			[4, 20],
			[9, 32],
			[9, 33],
			[14, 38],
		] as const) {
			expect(yellowAt(count, round)).toBe(yellowAt(count, round, 38));
			expect(yellowBan(count + 1, round)).toBe(yellowBan(count + 1, round, 38));
		}
	});

	it("34 kolejki: 17/29", () => {
		expect(yellowAt(4, 17, 34)).toBe(1);
		expect(yellowAt(4, 18, 34)).toBe(0);
		expect(yellowAt(9, 29, 34)).toBe(2);
		expect(yellowAt(9, 30, 34)).toBe(0);
		expect(liveAt(4, 17, 34)).toBe(1);
		expect(liveAt(4, 18, 34)).toBe(0);
	});

	it("46 kolejek: 23/39, 15. zolta zawsze 3", () => {
		expect(yellowAt(4, 23, 46)).toBe(1);
		expect(yellowAt(4, 24, 46)).toBe(0);
		expect(yellowAt(9, 39, 46)).toBe(2);
		expect(yellowAt(9, 40, 46)).toBe(0);
		expect(yellowAt(14, 46, 46)).toBe(3);
		expect(liveAt(9, 39, 46)).toBe(2);
		expect(liveAt(9, 40, 46)).toBe(0);
	});
});

describe("czestosc zoltych", () => {
	const N = 200_000;
	const yellowRate = (discipline: number, seed: number) => {
		const rng = createRng(seed);
		const p = player(discipline);
		let n = 0;
		for (let i = 0; i < N; i++) {
			if (matchEvents(p, freshState(), 10, rng).yellow) n++;
		}
		return n / N;
	};

	const rates: number[] = [];
	for (const [discipline, seed] of [
		[20, 11],
		[50, 12],
		[80, 13],
	] as const) {
		it(`zgodna z formula dla discipline ${discipline} (3 sigma)`, () => {
			const p =
				STATE_MODEL.yellowBase *
				Math.exp((STATE_MODEL.disciplineSlope * (50 - discipline)) / 50);
			const sigma = Math.sqrt((p * (1 - p)) / N);
			const rate = yellowRate(discipline, seed);
			rates.push(rate);
			expect(Math.abs(rate - p)).toBeLessThan(3 * sigma);
		});
	}

	it("rosnie, gdy discipline maleje", () => {
		const [low, mid, high] = [20, 50, 80].map((d) => yellowRate(d, 5));
		expect(low).toBeGreaterThan(mid ?? 0);
		expect(mid).toBeGreaterThan(high ?? 0);
	});
});

describe("kontuzje", () => {
	it("dlugosci w przedzialach i z wagami (3 sigma)", () => {
		const N = 200_000;
		const rng = createRng(21);
		const p = player(50);
		const counts = STATE_MODEL.injuryDurations.map(() => 0);
		let injuries = 0;
		let outOfRange = 0;
		for (let i = 0; i < N; i++) {
			const { injured } = matchEvents(p, freshState(), 10, rng);
			if (injured === 0) continue;
			injuries++;
			const idx = STATE_MODEL.injuryDurations.findIndex(
				(d) => injured >= d.matches[0] && injured <= d.matches[1],
			);
			if (idx < 0) outOfRange++;
			else counts[idx] = (counts[idx] ?? 0) + 1;
		}
		expect(outOfRange).toBe(0);
		// Fresh player of proneness 50 over 90 minutes (injuryChance).
		const rate = eventProbabilities(p, STATE_MODEL, freshState()).injury;
		const rateSigma = Math.sqrt((rate * (1 - rate)) / N);
		expect(Math.abs(injuries / N - rate)).toBeLessThan(3 * rateSigma);
		const totalWeight = STATE_MODEL.injuryDurations.reduce(
			(s, d) => s + d.weight,
			0,
		);
		STATE_MODEL.injuryDurations.forEach((d, i) => {
			const w = d.weight / totalWeight;
			const sigma = Math.sqrt((w * (1 - w)) / injuries);
			expect(Math.abs((counts[i] ?? 0) / injuries - w)).toBeLessThan(3 * sigma);
		});
	});

	it("nowa kontuzja nie skraca trwajacej", () => {
		const r = matchEvents(
			player(50),
			{ ...freshState(), injuredFor: 30 },
			10,
			scripted([0.99, 0.99, 0.99, 0, 0, 0]),
		);
		expect(r.injured).toBe(1);
		expect(r.state.injuredFor).toBe(30);
	});
});

describe("beforeRound", () => {
	it("regeneruje kondycje do max 100", () => {
		const low = beforeRound({ ...freshState(), fitness: 50 }, true);
		expect(low.state.fitness).toBe(50 + STATE_MODEL.fitnessRecovery);
		const high = beforeRound({ ...freshState(), fitness: 97 }, false);
		expect(high.state.fitness).toBe(100);
	});

	it("odlicza pauze i kontuzje tylko gdy klub gra", () => {
		const s = { ...freshState(), suspendedFor: 2, injuredFor: 1 };
		const idle = beforeRound(s, false);
		expect(idle.state.suspendedFor).toBe(2);
		expect(idle.state.injuredFor).toBe(1);
		const played = beforeRound(s, true);
		expect(played.state.suspendedFor).toBe(1);
		expect(played.state.injuredFor).toBe(0);
	});

	it("pauza 1 meczu: niedostepny dokladnie w najblizszej kolejce klubu", () => {
		const banned = { ...freshState(), suspendedFor: 1 };
		const next = beforeRound(banned, true);
		expect(next.available).toBe(false);
		const after = beforeRound(next.state, true);
		expect(after.available).toBe(true);
		expect(isAvailable(after.state)).toBe(true);
	});

	it("nie schodzi ponizej zera", () => {
		const r = beforeRound(freshState(), true);
		expect(r.state.suspendedFor).toBe(0);
		expect(r.state.injuredFor).toBe(0);
	});
});

describe("effectiveOverall", () => {
	it("swiezy neutralny zawodnik = overall", () => {
		expect(effectiveOverall(player(50, 70), freshState())).toBeCloseTo(70, 10);
	});

	it("liniowo: kondycja 77 = 77% overall (fitnessShare)", () => {
		expect(fitnessShare(77)).toBeCloseTo(0.77, 12);
		expect(fitnessShare(-5)).toBe(0);
		expect(fitnessShare(130)).toBe(1);
		expect(
			effectiveOverall(player(50, 70), { ...freshState(), fitness: 77 }),
		).toBeCloseTo(70 * 0.77, 10);
		expect(
			effectiveOverall(player(50, 70), {
				...freshState(),
				fitness: 77,
				form: 1,
			}),
		).toBeCloseTo(70 * 0.77 * (1 + STATE_MODEL.formWeight), 10);
	});

	it("nizsza kondycja i ujemna forma daja mniej", () => {
		const base = effectiveOverall(player(50, 70), freshState());
		expect(
			effectiveOverall(player(50, 70), { ...freshState(), fitness: 40 }),
		).toBeLessThan(base);
		expect(
			effectiveOverall(player(50, 70), { ...freshState(), form: -1 }),
		).toBeLessThan(base);
		expect(
			effectiveOverall(player(50, 70), { ...freshState(), form: 1 }),
		).toBeGreaterThan(base);
	});
});

describe("updateForm", () => {
	it("zbiega do +1 po serii wygranych i do -1 po porazkach", () => {
		let s = freshState();
		for (let i = 0; i < 60; i++) s = updateForm(s, "win");
		expect(s.form).toBeGreaterThan(0.99);
		expect(s.form).toBeLessThanOrEqual(1);
		for (let i = 0; i < 60; i++) s = updateForm(s, "loss");
		expect(s.form).toBeLessThan(-0.99);
	});

	it("remis przyciaga do zera", () => {
		const s = updateForm({ ...freshState(), form: 0.8 }, "draw");
		expect(s.form).toBeCloseTo(0.56, 10);
	});
});

describe("determinizm", () => {
	it("ten sam seed daje te same zdarzenia, a rng zuzywa 6 losowan", () => {
		const run = (seed: number) => {
			const rng = createRng(seed);
			const out = [];
			let s = freshState();
			for (let r = 1; r <= 200; r++) {
				const e = matchEvents(player(30), s, r, rng);
				out.push(e);
				s = e.state;
			}
			return out;
		};
		expect(run(7)).toEqual(run(7));
		expect(run(7)).not.toEqual(run(8));

		const NONE = [0.99, 0.99, 0.99, 0.99, 0, 0];
		const INJURY = [0.99, 0.99, 0.99, 0, 0, 0];
		const scenarios: [string, number[] | undefined][] = [
			["brak zdarzen", NONE],
			["zolta", YELLOW],
			["druga zolta", SECOND_YELLOW],
			["czerwona wprost", STRAIGHT],
			["kontuzja", INJURY],
			["rng stale 0.5", undefined],
		];
		for (const [label, values] of scenarios) {
			let calls = 0;
			const inner = values ? scripted(values) : () => 0.5;
			const counting: Rng = () => {
				calls++;
				return inner();
			};
			const e = matchEvents(player(50), freshState(), 1, counting);
			expect(calls, label).toBe(6);
			if (label === "kontuzja") expect(e.injured).toBeGreaterThan(0);
			if (label === "czerwona wprost") expect(e.red).toBe("straight");
		}
	});
});

describe("wspolne reguly zdarzen (mecz na zywo)", () => {
	it("matchEvents bit w bit jak przed wydzieleniem regul (staly seed)", () => {
		const rng = createRng(2026);
		let s = freshState();
		const out: unknown[] = [];
		for (let r = 1; r <= 400; r++) {
			const e = matchEvents(player(10 + (r % 80)), s, (r % 38) + 1, rng);
			out.push(e);
			s = e.state;
		}
		const str = JSON.stringify(out);
		let h = 0;
		for (let i = 0; i < str.length; i++) {
			h = (Math.imul(h, 31) + str.charCodeAt(i)) | 0;
		}
		// Golden hash computed with matchEvents from commit 5104c9b (before the extraction),
		// re-recorded after the fatigue-dependent injury hazard (lineup-subs-hints, 2026-12-06): the
		// cards and the rng stream are unchanged, the injuries follow the fitness.
		expect(h).toBe(-1692906527);
		expect(s).toEqual({
			fitness: 0,
			form: 0,
			yellowCount: 77,
			suspendedFor: 5,
			injuredFor: 25,
		});
	});

	it("eventProbabilities zgodne z formula kartek i kontuzji", () => {
		const p = eventProbabilities(player(20));
		const factor = Math.exp((STATE_MODEL.disciplineSlope * 30) / 50);
		expect(p.yellow).toBeCloseTo(STATE_MODEL.yellowBase * factor, 12);
		expect(p.red).toBeCloseTo(STATE_MODEL.redBase * factor, 12);
		expect(p.secondYellowShare).toBe(STATE_MODEL.secondYellowShare);
		expect(p.injury).toBe(injuryChance(player(20), 100, 0, 90));
		const tired = eventProbabilities(player(20), STATE_MODEL, {
			...freshState(),
			fitness: 60,
		});
		expect(tired.injury).toBe(injuryChance(player(20), 60, 0, 90));
		expect(tired.injury).toBeGreaterThan(p.injury);
	});

	it("applyLiveOutcome: koszt kondycji proporcjonalny do minut", () => {
		const none = { yellow: false, red: "none" as const, injured: 0 };
		const s = { ...freshState(), fitness: 80 };
		expect(applyLiveOutcome(s, { ...none, minutes: 90 }, 1).fitness).toBe(
			80 - STATE_MODEL.fitnessCost,
		);
		expect(
			applyLiveOutcome(s, { ...none, minutes: 30 }, 1).fitness,
		).toBeCloseTo(80 - STATE_MODEL.fitnessCost / 3, 10);
		expect(applyLiveOutcome(s, { ...none, minutes: 0 }, 1).fitness).toBe(80);
	});

	it("applyLiveOutcome: po dogrywce koszt kondycji do 120 minut", () => {
		const none = { yellow: false, red: "none" as const, injured: 0 };
		const s = { ...freshState(), fitness: 80 };
		const fitnessAfter = (minutes: number, matchEnd?: 90 | 120) =>
			applyLiveOutcome(s, { ...none, minutes, matchEnd }, 1).fitness;
		expect(fitnessAfter(120, 120)).toBeCloseTo(
			80 - (STATE_MODEL.fitnessCost * 4) / 3,
			10,
		);
		expect(fitnessAfter(130, 120)).toBe(fitnessAfter(120, 120));
		// Without extra time the minutes are cut to 90.
		expect(fitnessAfter(120)).toBe(fitnessAfter(90));
		expect(fitnessAfter(120, 90)).toBe(fitnessAfter(90));
	});

	it("applyLiveOutcome: kary jak w matchEvents", () => {
		const base = { injured: 0, minutes: 90 };
		const fifth = applyLiveOutcome(
			{ ...freshState(), yellowCount: 4 },
			{ ...base, yellow: true, red: "none" },
			19,
		);
		expect(fifth.yellowCount).toBe(5);
		expect(fifth.suspendedFor).toBe(1);
		const second = applyLiveOutcome(
			{ ...freshState(), yellowCount: 4 },
			{ ...base, yellow: true, red: "second-yellow" },
			10,
		);
		expect(second.yellowCount).toBe(4);
		expect(second.suspendedFor).toBe(1);
		const straight = applyLiveOutcome(
			freshState(),
			{ ...base, yellow: false, red: "straight" },
			10,
		);
		expect(straight.suspendedFor).toBe(3);
		const injured = applyLiveOutcome(
			{ ...freshState(), injuredFor: 5 },
			{ yellow: false, red: "none", injured: 2, minutes: 20 },
			10,
		);
		expect(injured.injuredFor).toBe(5);
		expect(
			applyLiveOutcome(
				freshState(),
				{ yellow: false, red: "none", injured: 4, minutes: 20 },
				10,
			).injuredFor,
		).toBe(4);
	});

	it("applyLiveOutcome: countYellows false (puchar) nie liczy zoltych, czerwone i kontuzje jak zawsze (league-cup p1)", () => {
		const base = { injured: 0, minutes: 90, countYellows: false };
		const fourth = { ...freshState(), yellowCount: 4 };
		const cup = applyLiveOutcome(
			fourth,
			{ ...base, yellow: true, red: "none" },
			19,
		);
		expect(cup.yellowCount).toBe(4);
		expect(cup.suspendedFor).toBe(0);
		// Explicit true and missing = today's behaviour.
		for (const countYellows of [true, undefined]) {
			const league = applyLiveOutcome(
				fourth,
				{ injured: 0, minutes: 90, yellow: true, red: "none", countYellows },
				19,
			);
			expect(league.yellowCount).toBe(5);
			expect(league.suspendedFor).toBe(1);
		}
		const second = applyLiveOutcome(
			fourth,
			{ ...base, yellow: true, red: "second-yellow" },
			10,
		);
		expect(second.yellowCount).toBe(4);
		expect(second.suspendedFor).toBe(1);
		const straight = applyLiveOutcome(
			freshState(),
			{ ...base, yellow: false, red: "straight" },
			10,
		);
		expect(straight.suspendedFor).toBe(3);
		const injured = applyLiveOutcome(
			freshState(),
			{ ...base, yellow: false, red: "none", injured: 3, minutes: 40 },
			10,
		);
		expect(injured.injuredFor).toBe(3);
		expect(injured.fitness).toBeCloseTo(
			100 - (STATE_MODEL.fitnessCost * 40) / 90,
			10,
		);
	});
});

describe("kondycja na zywo i ryzyko kontuzji (lineup-subs-hints)", () => {
	const prone = (injuryProneness: number): PlayerAttributes => ({
		...player(50),
		values: { ...flatValues(), injuryProneness },
	});

	it("kondycja na zywo spada o fitnessCost na 90 minut i nigdy nie jest ujemna", () => {
		expect(liveFitness(90, 0)).toBe(90);
		expect(liveFitness(90, 45)).toBeCloseTo(
			90 - STATE_MODEL.fitnessCost / 2,
			12,
		);
		expect(liveFitness(5, 120)).toBe(0);
		expect(liveFitness(0, 90)).toBe(0);
		expect(liveFitness(80, 90, { ...STATE_MODEL, fitnessCost: 0 })).toBe(80);
	});

	it("ryzyko rosnie ze zmeczeniem i z injuryProneness, 2x przy kondycji 50 wobec swiezego", () => {
		expect(injuryHazard(50, 50) / injuryHazard(100, 50)).toBeCloseTo(
			1 + STATE_MODEL.injuryFatigueWeight / 2,
			12,
		);
		expect(STATE_MODEL.injuryFatigueWeight).toBe(2);
		expect(injuryHazard(70, 50)).toBeGreaterThan(injuryHazard(90, 50));
		expect(injuryHazard(90, 80)).toBeGreaterThan(injuryHazard(90, 50));
		expect(injuryHazard(90, 20)).toBeLessThan(injuryHazard(90, 50));
		expect(injuryHazard(90, 0)).toBeGreaterThanOrEqual(0);
		expect(injuryChance(prone(50), 60, 0, 90)).toBeGreaterThan(
			injuryChance(prone(50), 95, 0, 90),
		);
		expect(injuryChance(prone(90), 90, 0, 90)).toBeGreaterThan(
			injuryChance(prone(50), 90, 0, 90),
		);
	});

	it("srednie ryzyko w stanie odniesienia = injuryRate", () => {
		// Reference state: fatigue injuryReferenceFatigue, proneness symmetric around 50.
		const f = 100 * (1 - STATE_MODEL.injuryReferenceFatigue);
		const mean =
			[10, 30, 50, 70, 90].reduce((sum, p) => sum + injuryHazard(f, p), 0) / 5;
		expect(mean).toBeCloseTo(1, 12);
		// Without in-match fatigue a player at the reference fitness has injuryRate per 90.
		const still = { ...STATE_MODEL, fitnessCost: 0 };
		expect(injuryChance(prone(50), f, 0, 90, still)).toBeCloseTo(
			STATE_MODEL.injuryRate,
			12,
		);
	});

	it("szansa w postaci zamknietej = calka ryzyka po minutach (takze po spadku do 0)", () => {
		const numeric = (kickoff: number, from: number, to: number) => {
			let sum = 0;
			const steps = 20_000;
			const dt = (to - from) / steps;
			for (let k = 0; k < steps; k++) {
				const t = from + (k + 0.5) * dt;
				sum += injuryHazard(liveFitness(kickoff, t), 60) * dt;
			}
			return (STATE_MODEL.injuryRate * sum) / 90;
		};
		for (const [kickoff, from, to] of [
			[100, 0, 90],
			[70, 30, 90],
			[8, 0, 120],
			[50, 90, 120],
		] as const) {
			expect(injuryChance(prone(60), kickoff, from, to)).toBeCloseTo(
				numeric(kickoff, from, to),
				6,
			);
		}
		expect(injuryChance(prone(60), 80, 40, 40)).toBe(0);
	});
});
