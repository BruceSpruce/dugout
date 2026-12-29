import { describe, expect, it } from "vitest";
import { flatValues } from "~/engine/__fixtures__/attribute-values";

import type { PlayerAttributes, Position } from "~/engine/attributes";
import { fitnessShare, freshState, STATE_MODEL } from "~/engine/player-state";
import {
	aiProposal,
	sortSquad,
	squadForRound,
	unavailablePlayers,
	unavailableReason,
	validateAvailability,
	validateLineup,
	withCareerMinutes,
} from "./lineup";

const player = (
	playerId: number,
	position: Position,
	overall: number,
): PlayerAttributes => ({
	playerId,
	name: `P${playerId}`,
	clubId: 1,
	position,
	minutes: 900,
	attack: overall,
	creativity: overall,
	defense: overall,
	goalkeeping: overall,
	discipline: overall,
	overall,
	values: flatValues(overall),
	heightCm: null,
});

// 2 GK, 7 DEF, 7 MID, 5 ATT = 21 players, ids 1..21.
const squad: PlayerAttributes[] = [
	...[1, 2].map((i) => player(i, "Goalkeeper", 70 - i)),
	...[3, 4, 5, 6, 7, 8, 9].map((i) => player(i, "Defender", 80 - i)),
	...[10, 11, 12, 13, 14, 15, 16].map((i) => player(i, "Midfielder", 90 - i)),
	...[17, 18, 19, 20, 21].map((i) => player(i, "Attacker", 100 - i)),
];
const ids = new Set(squad.map((p) => p.playerId));

const good = {
	formation: "4-4-2",
	style: "balanced",
	starters: [1, 3, 4, 5, 6, 10, 11, 12, 13, 17, 18],
	bench: [2, 7, 8, 9, 14, 15, 16, 19, 20],
};

const error = (r: ReturnType<typeof validateLineup>) => (r.ok ? null : r.error);

describe("validateLineup", () => {
	it("accepts a correct lineup", () => {
		expect(validateLineup(good, ids)).toEqual({ ok: true });
		expect(validateLineup({ ...good, bench: [] }, ids)).toEqual({ ok: true });
	});

	it("rejects too few starters", () => {
		const r = validateLineup(
			{ ...good, starters: good.starters.slice(0, 10) },
			ids,
		);
		expect(error(r)).toEqual({ code: "lineupSize", params: { n: 11 } });
	});

	it("rejects a duplicate starter", () => {
		const starters = [...good.starters.slice(0, 10), 1];
		expect(error(validateLineup({ ...good, starters }, ids))).toEqual({
			code: "starterDuplicate",
		});
	});

	it("rejects a starter outside the squad", () => {
		const starters = [...good.starters.slice(0, 10), 999];
		expect(error(validateLineup({ ...good, starters }, ids))).toEqual({
			code: "starterNotInSquad",
		});
	});

	it("rejects a bench over 9", () => {
		const bench = [...good.bench, 16];
		expect(error(validateLineup({ ...good, bench }, ids))).toEqual({
			code: "benchSize",
			params: { max: 9 },
		});
	});

	it("rejects a starter on the bench", () => {
		const bench = [...good.bench.slice(0, 8), 1];
		expect(error(validateLineup({ ...good, bench }, ids))).toEqual({
			code: "starterOnBench",
		});
	});

	it("rejects bench duplicates and outsiders", () => {
		expect(error(validateLineup({ ...good, bench: [2, 2] }, ids))).toEqual({
			code: "benchDuplicate",
		});
		expect(error(validateLineup({ ...good, bench: [999] }, ids))).toEqual({
			code: "benchNotInSquad",
		});
	});

	it("rejects an unknown formation and style", () => {
		expect(error(validateLineup({ ...good, formation: "9-1-1" }, ids))).toEqual(
			{ code: "unknownFormation" },
		);
		expect(error(validateLineup({ ...good, style: "crazy" }, ids))).toEqual({
			code: "unknownStyle",
		});
	});

	it("does not treat Object.prototype keys as formations", () => {
		for (const formation of ["toString", "constructor", "__proto__"]) {
			expect(error(validateLineup({ ...good, formation }, ids))).toEqual({
				code: "unknownFormation",
			});
		}
	});
});

describe("aiProposal", () => {
	it("gives a valid lineup in slot order with a 9-player bench", () => {
		const p = aiProposal(squad, "4-3-3");
		expect(p.formation).toBe("4-3-3");
		expect(p.style).toBe("balanced");
		expect(p.starters).toHaveLength(11);
		expect(p.bench).toHaveLength(9);
		expect(p.starters[0]).toBe(1); // best goalkeeper first
		expect(validateLineup(p, ids)).toEqual({ ok: true });
	});

	it("bench holds the best remaining by overall", () => {
		const p = aiProposal(squad, "4-4-2");
		const rest = squad
			.filter((x) => !p.starters.includes(x.playerId))
			.sort((a, b) => b.overall - a.overall)
			.slice(0, 9)
			.map((x) => x.playerId);
		expect(p.bench).toEqual(rest);
	});

	it("returns fewer than 11 starters for a tiny squad", () => {
		expect(aiProposal(squad.slice(0, 5), "4-4-2").starters.length).toBeLessThan(
			11,
		);
	});
});

describe("sortSquad", () => {
	it("orders GK, DEF, MID, ATT then overall descending", () => {
		const sorted = sortSquad([...squad].reverse());
		expect(sorted.map((p) => p.position[0])).toEqual(
			squad.map((p) => p.position[0]),
		);
		expect(sorted[0]?.playerId).toBe(1);
		expect(sorted[2]?.playerId).toBe(3);
	});
});

describe("squadForRound", () => {
	it("pomija niedostepnych i liczy effectiveOverall po regeneracji", () => {
		const states = new Map([
			[17, { ...freshState(), injuredFor: 2 }],
			[18, { ...freshState(), suspendedFor: 1 }],
			[19, { ...freshState(), fitness: 50 }],
		]);
		const r = squadForRound(squad, states);
		expect(r.available.map((p) => p.playerId)).not.toContain(17);
		expect(r.available.map((p) => p.playerId)).not.toContain(18);
		const tired = r.withStatus.find((p) => p.playerId === 19);
		expect(tired?.status.fitness).toBe(50 + STATE_MODEL.fitnessRecovery);
		// Linear fitness: 60.5% of the overall (fitnessShare).
		expect(tired?.status.effectiveOverall).toBeCloseTo(
			Math.round(81 * fitnessShare(50 + STATE_MODEL.fitnessRecovery) * 10) / 10,
			10,
		);
		expect(tired?.overall).toBe(81);
		const hurt = r.withStatus.find((p) => p.playerId === 17);
		expect(hurt?.status).toMatchObject({ injuredFor: 2, available: false });
		expect(aiProposal(r.available, "4-4-2").starters).not.toContain(17);
	});

	it("powod niedostepnosci: rodzaj i liczba meczow (odmiana w src/i18n/error-text.test.ts)", () => {
		expect(unavailableReason(undefined)).toBeNull();
		expect(unavailableReason({ ...freshState(), injuredFor: 1 })).toEqual({
			kind: "injury",
			matches: 1,
		});
		expect(
			unavailableReason({ ...freshState(), suspendedFor: 2, injuredFor: 0 }),
		).toEqual({ kind: "suspension", matches: 2 });
	});
});

describe("unavailablePlayers", () => {
	const problem = (where: string, name: string, code: string, n: number) => ({
		code: "playerUnavailable",
		params: { where, name, reason: { code, params: { n } } },
	});

	it("names everybody who cannot play, starters first; the save and the start refuse the first", () => {
		const states = new Map([
			[7, { ...freshState(), suspendedFor: 1 }],
			[17, { ...freshState(), injuredFor: 9 }],
			// Not in the lineup.
			[21, { ...freshState(), injuredFor: 3 }],
		]);
		const all = unavailablePlayers(good, squad, states);
		expect(all).toEqual([
			problem("starters", "P17", "unavailableInjury", 9),
			problem("bench", "P7", "unavailableSuspension", 1),
		]);
		expect(validateAvailability(good, squad, states)).toEqual({
			ok: false,
			error: all[0],
		});
	});

	it("is empty when everybody can play", () => {
		expect(unavailablePlayers(good, squad, new Map())).toEqual([]);
		expect(validateAvailability(good, squad, new Map())).toEqual({ ok: true });
	});
});

describe("withCareerMinutes", () => {
	const squad = [
		{ playerId: 1, minutes: 2500 },
		{ playerId: 2, minutes: 900 },
	];
	const out = withCareerMinutes(squad, [
		{ playerId: 1, seasonMinutes: 90, careerMinutes: 270 },
	]);

	it("gives a player without rows 0 / 0", () => {
		expect(out[1]).toMatchObject({ seasonMinutes: 0, careerMinutes: 0 });
	});

	it("keeps the season within the career", () => {
		for (const p of out)
			expect(p.seasonMinutes).toBeLessThanOrEqual(p.careerMinutes);
		expect(out[0]).toMatchObject({ seasonMinutes: 90, careerMinutes: 270 });
	});

	it("drops the import minutes", () => {
		for (const p of out) expect("minutes" in p).toBe(false);
	});
});
