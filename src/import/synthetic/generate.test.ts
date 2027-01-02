import { describe, expect, it } from "vitest";
import type { PlayerAttributes, PlayerInput } from "~/engine/attributes";
import { clubStrength, spearman } from "~/engine/club-strength";
import { FORMATIONS } from "~/engine/tactics";
import { computeTierAttributes } from "~/engine/tier-strength";
import {
	clubBases,
	generateCoach,
	generatePerson,
	generateSquad,
	SQUAD_MODEL,
} from "./generate";
import { COUNTRIES, type Country, NAME_POOLS } from "./names";

const squad = (clubKey = "club-a", base = 0, clubMatches = 38, season = 2024) =>
	generateSquad({ clubKey, country: "Spain", base, clubMatches, season });

describe("name pools", () => {
	it("have enough names per country", () => {
		for (const c of COUNTRIES) {
			expect(NAME_POOLS[c].first.length).toBeGreaterThanOrEqual(60);
			expect(NAME_POOLS[c].last.length).toBeGreaterThanOrEqual(120);
		}
	});
});

describe("generateSquad", () => {
	it("is deterministic for the same seed and differs between clubs", () => {
		expect(squad("club-a")).toEqual(squad("club-a"));
		expect(squad("club-a")).not.toEqual(squad("club-b"));
	});

	it("has 25 players split 3/8/8/6 with unique source keys", () => {
		const s = squad();
		expect(s).toHaveLength(25);
		const by = (p: string) => s.filter((x) => x.position === p).length;
		expect([
			by("Goalkeeper"),
			by("Defender"),
			by("Midfielder"),
			by("Attacker"),
		]).toEqual([3, 8, 8, 6]);
		expect(new Set(s.map((p) => p.sourceKey)).size).toBe(25);
		expect(s[0]?.sourceKey).toBe("gen:club-a:2024:1");
		expect(s[24]?.sourceKey).toBe("gen:club-a:2024:25");
	});

	it("keeps names, dates and ratings in shape", () => {
		for (const p of squad("club-n", 1)) {
			expect(p.name).toBe(`${p.firstName.charAt(0)}. ${p.lastName}`);
			expect(p.birthDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
			const age =
				(Date.UTC(2024, 6, 1) - Date.parse(p.birthDate)) /
				(365.25 * 86_400_000);
			expect(age).toBeGreaterThanOrEqual(17);
			expect(age).toBeLessThanOrEqual(36);
			if (p.stats.rating !== null) {
				expect(p.stats.rating).toBeGreaterThanOrEqual(6);
				expect(p.stats.rating).toBeLessThanOrEqual(8);
			}
		}
	});

	it("keeps counter invariants and minutes within club minutes", () => {
		for (const clubMatches of [0, 1, 10, 38]) {
			for (const key of ["a", "b", "c", "d", "e"]) {
				for (const p of squad(key, 1.2, clubMatches)) {
					const { minutes, counters: c } = p.stats;
					expect(minutes).toBeLessThanOrEqual(clubMatches * 90);
					expect(Number.isInteger(minutes)).toBe(true);
					expect(minutes).toBeGreaterThanOrEqual(0);
					if (minutes === 0) expect(p.stats.rating).toBeNull();
					for (const v of Object.values(c)) {
						expect(Number.isInteger(v)).toBe(true);
						expect(v).toBeGreaterThanOrEqual(0);
					}
					expect(c.duelsWon).toBeLessThanOrEqual(c.duels);
					expect(c.shotsOn).toBeLessThanOrEqual(c.shotsTotal);
					expect(c.penaltyScored).toBeLessThanOrEqual(c.goals);
				}
			}
		}
	});

	it("produces league totals near the Premier League level", () => {
		let goals = 0;
		let yellows = 0;
		const clubs = 20;
		for (let i = 0; i < clubs; i++) {
			for (const p of squad(`t${i}`, 0)) {
				goals += p.stats.counters.goals;
				yellows += p.stats.counters.yellowCards;
			}
		}
		const matches = (clubs * 38) / 2;
		expect(goals / matches).toBeGreaterThan(2.3);
		expect(goals / matches).toBeLessThan(3.4);
		expect(yellows / matches).toBeGreaterThan(3);
		expect(yellows / matches).toBeLessThan(5.5);
	});
});

describe("generateCoach", () => {
	it("is deterministic and picks a known formation", () => {
		const a = generateCoach({ clubKey: "x", country: "Italy", season: 2024 });
		expect(a).toEqual(
			generateCoach({ clubKey: "x", country: "Italy", season: 2024 }),
		);
		expect(Object.keys(FORMATIONS)).toContain(a.formation);
		expect(a.name).toBe(`${a.firstName} ${a.lastName}`);
		expect(a.birthDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		for (const k of ["a", "b", "c", "d", "e", "f"]) {
			const c = generateCoach({ clubKey: k, country: "France", season: 2024 });
			expect(Object.keys(FORMATIONS)).toContain(c.formation);
			expect(SQUAD_MODEL.formationWeights[c.formation]).toBeGreaterThan(0);
		}
	});
});

describe("clubBases", () => {
	it("orders bases like ppg and falls back to a linear ramp", () => {
		const b = clubBases([
			{ clubKey: "a", ppg: 2.2 },
			{ clubKey: "b", ppg: 1.4 },
			{ clubKey: "c", ppg: 0.7 },
		]);
		expect(b.get("a") ?? 0).toBeGreaterThan(b.get("b") ?? 0);
		expect(b.get("b") ?? 0).toBeGreaterThan(b.get("c") ?? 0);
		const lin = clubBases([
			{ clubKey: "a", ppg: null },
			{ clubKey: "b", ppg: null },
			{ clubKey: "c", ppg: null },
		]);
		expect(lin.get("a")).toBeGreaterThan(lin.get("b") ?? 0);
		expect(lin.get("b")).toBeCloseTo(0);
		expect(lin.get("c")).toBeLessThan(0);
	});
});

describe("generated strength follows the table", () => {
	for (const n of [18, 20, 24]) {
		it(`Spearman(strength, -place) >= 0.8 for ${n} clubs`, () => {
			const table = Array.from({ length: n }, (_, i) => ({
				clubKey: `club-${i}`,
				ppg: 2.3 - (1.7 * i) / (n - 1),
			}));
			const bases = clubBases(table);
			const clubMatches = 2 * (n - 1);
			const inputs: PlayerInput[] = [];
			let id = 1;
			table.forEach((t, clubId) => {
				const players = generateSquad({
					clubKey: t.clubKey,
					country: "England",
					base: bases.get(t.clubKey) ?? 0,
					clubMatches,
					season: 2024,
				});
				for (const p of players) {
					inputs.push({
						playerId: id++,
						name: p.name,
						clubId,
						position: p.position,
						minutes: p.stats.minutes,
						ratingMinutes: p.stats.rating,
						clubPlayedMinutes: clubMatches * 90,
						heightCm: p.heightCm,
						counters: p.stats.counters,
					});
				}
			});
			const attrs = computeTierAttributes(inputs, 1);
			const byClub = new Map<number, PlayerAttributes[]>();
			for (const a of attrs) {
				byClub.set(a.clubId, [...(byClub.get(a.clubId) ?? []), a]);
			}
			const strength = table.map((_, i) => clubStrength(byClub.get(i) ?? []));
			const rho = spearman(
				strength,
				table.map((_, i) => -(i + 1)),
			);
			expect(rho).toBeGreaterThanOrEqual(0.8);
		});
	}
});

describe("generatePerson", () => {
	it("gives the same person for a key, mostly of the club's country", () => {
		const people = Array.from({ length: 300 }, (_, i) =>
			generatePerson(`academy:1:2:3:${i}`, "England"),
		);
		expect(generatePerson("academy:1:2:3:0", "England")).toEqual(people[0]);
		for (const p of people) {
			expect(p.name).toBe(`${p.firstName.charAt(0)}. ${p.lastName}`);
			expect(NAME_POOLS[p.nationality as Country].last).toContain(p.lastName);
		}
		const home = people.filter((p) => p.nationality === "England").length;
		expect(home).toBeGreaterThan(150);
		expect(home).toBeLessThan(300);
	});
});
