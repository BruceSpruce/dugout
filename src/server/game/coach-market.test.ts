import { describe, expect, it } from "vitest";

import { COACH_MARKET, newCoachPoints } from "~/engine/coach-market";
import {
	coachWindowSeed,
	planCoachWindow,
	type WindowLedgerRow,
	type WindowSeat,
	windowInputs,
} from "./coach-market";

const seat = (
	over: Partial<WindowSeat> & { clubId: number; tier: number },
): WindowSeat => ({
	coachId: over.clubId + 100,
	isHuman: false,
	points: 100,
	previousTier: null,
	relegated: false,
	...over,
});

const losses = (
	coachId: number,
	clubId: number,
	n: number,
	from = 1,
): WindowLedgerRow[] =>
	Array.from({ length: n }, (_, i) => ({
		coachId,
		clubId,
		step: from + i,
		score: 0,
		stage: "league" as const,
		opponentClubId: 999,
	}));

/** One league loss of `coachId` at `clubId` at position `step`, with `over` applied. */
const row = (
	coachId: number,
	clubId: number,
	step: number,
	over: Partial<WindowLedgerRow> = {},
): WindowLedgerRow => ({
	coachId,
	clubId,
	step,
	score: 0,
	stage: "league",
	opponentClubId: 999,
	...over,
});

/** A world of `perTier` clubs in tiers 1-5, club id = tier * 100 + i. */
const world = (perTier = 6): WindowSeat[] =>
	[1, 2, 3, 4, 5].flatMap((tier) =>
		Array.from({ length: perTier }, (_, i) =>
			seat({
				clubId: tier * 100 + i,
				tier,
				points: 600 - tier * 100 + i,
			}),
		),
	);

const plan = (
	over: Partial<Parameters<typeof planCoachWindow>[0]> = {},
): ReturnType<typeof planCoachWindow> =>
	planCoachWindow({
		gameId: 7,
		seasonNo: 1,
		window: "winter",
		year: 2025,
		seats: world(),
		ledger: [],
		ledgerTiers: new Map(world().map((s) => [s.clubId, s.tier])),
		unemployed: [],
		coachCount: 30,
		...over,
	});

describe("windowInputs", () => {
	it("counts the longest league loss run of the coach at his club only", () => {
		const s = seat({ clubId: 1, tier: 2, coachId: 11 });
		const ledger: WindowLedgerRow[] = [
			...losses(11, 1, 3, 1),
			row(11, 1, 4, { score: 0.5 }),
			...losses(11, 1, 2, 5),
			// Another club of the same coach, another coach of the club, a cup loss: not counted.
			...losses(11, 2, 9, 10),
			...losses(12, 1, 9, 10),
			row(11, 1, 20, { stage: "cup" }),
		];
		// Out of order on purpose: sorted by position.
		const out = windowInputs([s], [...ledger].reverse(), new Map());
		expect(out.get(11)?.lossRun).toBe(3);
	});

	it("flags a cup exit against a lower-tier club, shootout losses included", () => {
		const tiers = new Map([
			[1, 2],
			[2, 3],
			[3, 1],
		]);
		const cup = (score: number, opponentClubId: number): WindowLedgerRow => ({
			coachId: 11,
			clubId: 1,
			step: 3,
			score,
			stage: "cup",
			opponentClubId,
		});
		const upset = (row: WindowLedgerRow) =>
			windowInputs(
				[seat({ clubId: 1, tier: 2, coachId: 11 })],
				[row],
				tiers,
			).get(11)?.cupUpset;
		expect(upset(cup(0, 2))).toBe(true);
		expect(upset(cup(0.25, 2))).toBe(true);
		expect(upset(cup(0.75, 2))).toBe(false);
		// Knocked out by a higher-tier club, or a club outside the tiers: no upset.
		expect(upset(cup(0, 3))).toBe(false);
		expect(upset(cup(0, 99))).toBe(false);
	});
});

describe("planCoachWindow", () => {
	it("forceSackHuman (smoke hook) sacks the human whatever his draws and leaves the AI sackings alone", () => {
		const seats = world().map((s) =>
			s.clubId === 200 ? { ...s, isHuman: true } : s,
		);
		const base = plan({ seats });
		const forced = plan({ seats, forceSackHuman: true });
		expect(base.sacked.some((x) => x.coachId === 300)).toBe(false);
		expect(forced.sacked).toEqual([
			...base.sacked,
			{ coachId: 300, clubId: 200, reason: "random" },
		]);
		// Sacked in this window: no offers for him.
		expect(forced.offers).toEqual([]);
	});

	it("is deterministic and seeded by game, season and window", () => {
		const ledger = world().flatMap((s) => losses(s.coachId, s.clubId, 8));
		expect(plan({ ledger })).toEqual(plan({ ledger }));
		expect(coachWindowSeed(7, 1, "winter")).not.toBe(
			coachWindowSeed(7, 1, "summer"),
		);
		expect(coachWindowSeed(7, 1, "winter")).not.toBe(
			coachWindowSeed(7, 2, "winter"),
		);
	});

	it("fills every vacancy but the offered ones, never poaches the human, moves each coach at most once", () => {
		const seats = world().map((s) =>
			s.clubId === 200 ? { ...s, isHuman: true } : s,
		);
		// Every coach on a long loss run: about lossRunSackChance of tiers 1-4 go.
		const ledger = seats.flatMap((s) => losses(s.coachId, s.clubId, 10));
		let sackedTotal = 0;
		for (let seasonNo = 1; seasonNo <= 20; seasonNo++) {
			const p = plan({
				seasonNo,
				seats,
				ledger,
				unemployed: [{ coachId: 1, points: 50 }],
			});
			sackedTotal += p.sacked.length;
			const offered = new Set(p.offers.map((o) => o.clubId));
			const sackedClubs = p.sacked
				.map((x) => x.clubId)
				.filter((c) => !offered.has(c));
			const poachedFrom = p.hires.flatMap((h) =>
				h.fromClubId === null ? [] : [h.fromClubId],
			);
			// Every club left (sacked or poached) and not offered is filled exactly once.
			expect(p.hires.map((h) => h.clubId).sort()).toEqual(
				[...sackedClubs, ...poachedFrom].sort(),
			);
			const movers = p.hires.flatMap((h) =>
				"coachId" in h.coach ? [h.coach.coachId] : [],
			);
			expect(new Set(movers).size).toBe(movers.length);
			for (const x of p.sacked) {
				expect(movers).not.toContain(x.coachId);
				expect(["losses", "random"]).toContain(x.reason);
			}
			// The human (coach 300 of club 200) is never poached or hired by the chain.
			expect(movers).not.toContain(300);
			expect(poachedFrom).not.toContain(200);
			for (const h of p.hires) {
				if (h.source === "new" && "new" in h.coach) {
					expect(h.coach.new.clubKey).toMatch(/^game:7:coach:3\d$/);
				}
			}
			// Tier 5 never sacks.
			expect(p.sacked.every((x) => x.clubId < 500)).toBe(true);
		}
		expect(sackedTotal).toBeGreaterThan(0);
	});

	it("sacks the human by the same criteria on his own stream, AI draws unchanged", () => {
		const human = world().map((s) =>
			s.clubId === 200 ? { ...s, isHuman: true } : s,
		);
		const withoutHuman = world().filter((s) => s.clubId !== 200);
		let humanSacked = 0;
		for (let seasonNo = 1; seasonNo <= 60; seasonNo++) {
			const ledger = human.flatMap((s) => losses(s.coachId, s.clubId, 10));
			const p = plan({ seasonNo, seats: human, ledger });
			const q = plan({ seasonNo, seats: withoutHuman, ledger });
			const ai = (x: { coachId: number }[]) =>
				x.filter((s) => s.coachId !== 300);
			expect(ai(p.sacked)).toEqual(q.sacked);
			const own = p.sacked.find((x) => x.coachId === 300);
			if (own) {
				humanSacked++;
				expect(own.clubId).toBe(200);
				expect(["losses", "random"]).toContain(own.reason);
				// Sacked in this window: no offers; his club is filled by the chain.
				expect(p.offers).toEqual([]);
				expect(p.hires.some((h) => h.clubId === 200)).toBe(true);
			}
		}
		expect(humanSacked).toBeGreaterThan(0);
		// Without losses (and almost no random luck) he stays.
		expect(plan({ seats: human }).sacked.some((x) => x.coachId === 300)).toBe(
			false,
		);
	});

	it("offers an employed human the vacancies of his tier and above, held out of the chain", () => {
		// The human leads tier-2 club 200 with points well above every median.
		const seats = world().map((s) =>
			s.clubId === 200 ? { ...s, isHuman: true, points: 10_000 } : s,
		);
		// Only tiers 1-3 lose (the human does not).
		const ledger = seats
			.filter((s) => s.tier <= 3 && !s.isHuman)
			.flatMap((s) => losses(s.coachId, s.clubId, 10));
		let checked = 0;
		for (let seasonNo = 1; seasonNo <= 40; seasonNo++) {
			const p = plan({ seasonNo, seats, ledger });
			// Bad luck can sack him too: then no offers (covered above).
			if (p.sacked.some((x) => x.coachId === 300)) continue;
			const eligible = p.sacked
				.filter((x) => x.clubId < 300)
				.map((x) => x.clubId)
				.sort((a, b) => a - b);
			expect(p.offers.map((o) => o.clubId)).toEqual(eligible.slice(0, 3));
			for (const o of p.offers) {
				expect(o.kind).toBe("vacancy");
				expect(o.tier).toBeLessThanOrEqual(2);
				expect(p.hires.some((h) => h.clubId === o.clubId)).toBe(false);
			}
			// A tier-3 vacancy is never offered, but filled.
			for (const x of p.sacked.filter((x) => x.clubId >= 300)) {
				expect(p.hires.some((h) => h.clubId === x.clubId)).toBe(true);
			}
			if (p.offers.length > 0) checked++;
		}
		expect(checked).toBeGreaterThan(0);
	});

	it("gives an unemployed human a replace offer when nobody is sacked", () => {
		const p = plan({
			seats: world(),
			unemployed: [{ coachId: 1, points: 300, isHuman: true }],
		});
		expect(p.sacked).toEqual([]);
		// 300 points >= half the tier-1 median: target tier 1, its weakest coach (club 100, 500 points).
		expect(p.offers).toEqual([
			{ clubId: 100, tier: 1, kind: "replace", replacedCoachId: 200 },
		]);
		expect(p.hires).toEqual([]);
	});

	it("offers an unemployed human vacancies and never hires him through the chain", () => {
		const ledger = world().flatMap((s) => losses(s.coachId, s.clubId, 10));
		let checked = 0;
		for (let seasonNo = 1; seasonNo <= 20; seasonNo++) {
			const p = plan({
				seasonNo,
				ledger,
				unemployed: [{ coachId: 1, points: 300, isHuman: true }],
			});
			expect(
				p.hires.some((h) => "coachId" in h.coach && h.coach.coachId === 1),
			).toBe(false);
			if (p.sacked.length === 0) continue;
			checked++;
			expect(p.offers.length).toBeGreaterThan(0);
			expect(p.offers.every((o) => o.kind === "vacancy")).toBe(true);
			expect(p.offers.length).toBeLessThanOrEqual(3);
		}
		expect(checked).toBeGreaterThan(0);
	});

	it("hires the unemployed first when they have the best points, poaches otherwise", () => {
		const seats = world();
		const ledger = losses(101, 1, 10);
		const target = seats.map((s) =>
			s.clubId === 100 ? { ...s, coachId: 101 } : s,
		);
		const lossy = target.flatMap((s) =>
			s.clubId === 100 ? losses(101, 100, 10) : [],
		);
		// Find a season whose draw sacks the tier-1 coach of club 100.
		let found = false;
		for (let seasonNo = 1; seasonNo <= 50 && !found; seasonNo++) {
			const strong = plan({
				seasonNo,
				seats: target,
				ledger: [...ledger, ...lossy],
				unemployed: [{ coachId: 1, points: 10_000 }],
			});
			if (!strong.sacked.some((x) => x.clubId === 100)) continue;
			found = true;
			expect(strong.hires.find((h) => h.clubId === 100)).toEqual({
				clubId: 100,
				coach: { coachId: 1 },
				source: "unemployed",
				fromClubId: null,
			});
			const weak = plan({
				seasonNo,
				seats: target,
				ledger: [...ledger, ...lossy],
				unemployed: [{ coachId: 1, points: 0 }],
			});
			const hire = weak.hires.find((h) => h.clubId === 100);
			// The best tier-2 coach (club 205, 405 points) beats the unemployed and is poached; his
			// club fills its own vacancy in the same window.
			expect(hire?.source).toBe("poached");
			expect(hire?.fromClubId).toBe(205);
			expect(weak.hires.some((h) => h.clubId === 205)).toBe(true);
		}
		expect(found).toBe(true);
	});

	it("generates a new coach with the tier's start points when nobody qualifies", () => {
		// A tier-4 vacancy: tier-5 coaches far below the share of the median, nobody unemployed.
		const seats = world().map((s) => (s.tier === 5 ? { ...s, points: 0 } : s));
		let checked = false;
		for (let seasonNo = 1; seasonNo <= 50 && !checked; seasonNo++) {
			const p = plan({
				seasonNo,
				seats,
				ledger: seats
					.filter((s) => s.tier === 4)
					.flatMap((s) => losses(s.coachId, s.clubId, 10)),
			});
			const hire = p.hires.find((h) => h.clubId >= 400 && h.clubId < 500);
			if (!hire) continue;
			checked = true;
			expect(hire.source).toBe("new");
			expect("new" in hire.coach && hire.coach.new.points).toBe(
				newCoachPoints(4),
			);
			expect("new" in hire.coach && hire.coach.new.name.length).toBeGreaterThan(
				0,
			);
			if ("new" in hire.coach) {
				expect(hire.coach.new.nationality).toEqual(expect.any(String));
				expect(hire.coach.new.birthDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
			}
		}
		expect(checked).toBe(true);
		expect(COACH_MARKET.poachMinShare).toBeGreaterThan(0);
	});

	it("sacks for relegation into the pool by the old tier in the summer only", () => {
		const relegated = seat({
			clubId: 500,
			tier: 5,
			previousTier: 4,
			relegated: true,
		});
		const sackedIn = (window: "summer" | "winter") => {
			let n = 0;
			for (let seasonNo = 1; seasonNo <= 200; seasonNo++) {
				n += plan({
					seasonNo,
					window,
					seats: [relegated, ...world().filter((s) => s.tier < 5)],
				}).sacked.filter(
					(x) => x.clubId === 500 && x.reason === "relegation",
				).length;
			}
			return n;
		};
		expect(sackedIn("summer")).toBeGreaterThan(0);
		expect(sackedIn("winter")).toBe(0);
	});
});
