import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { COACH_MARKET, newCoachPoints } from "~/engine/coach-market";
import { hashString } from "~/engine/rng";
import {
	COMMUNITY_SHIELD_ID,
	COPA_DEL_REY_ID,
	FA_CUP_ID,
	SUPERCOPA_ID,
} from "~/engine/world-calendar";
import {
	coachCountries,
	coachWindowSeed,
	type LeagueClub,
	marketOf,
	planCoachWindow,
	runCoachWindow,
	type WindowLedgerRow,
	type WindowMatchRow,
	type WindowPlan,
	type WindowSeat,
	windowInputs,
	windowLedgerOf,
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

/** Spanish clubs and coaches of the tests have ids from 1000 on. */
const countryOfId = (id: number) => (id >= 1000 ? "Spain" : "England");

const plan = (
	over: Partial<Parameters<typeof planCoachWindow>[0]> = {},
): WindowPlan =>
	planCoachWindow({
		gameId: 7,
		seasonNo: 1,
		window: "winter",
		countryOf: new Map(
			[...(over.seats ?? world()), ...(over.unemployed ?? [])].map((c) => [
				c.coachId,
				countryOfId(c.coachId),
			]),
		),
		countryOfClub: countryOfId,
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
		expect(coachWindowSeed(7, 1, "winter", "England")).not.toBe(
			coachWindowSeed(7, 1, "summer", "England"),
		);
		expect(coachWindowSeed(7, 1, "winter", "England")).not.toBe(
			coachWindowSeed(7, 2, "winter", "England"),
		);
	});

	it("keeps the seed of careers with England alone; another country has its own", () => {
		// Written down from the code before the countries: a change would change every career.
		expect(coachWindowSeed(7, 1, "winter", "England")).toBe(698887947);
		expect(coachWindowSeed(7, 1, "winter", "Spain")).not.toBe(
			coachWindowSeed(7, 1, "winter", "England"),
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

describe("coachCountries", () => {
	const clubs = new Map([
		[1, { tier: 1, country: "England" as const }],
		[2, { tier: 1, country: "Spain" as const }],
	]);

	it("is the country of the club, of the last club while unemployed, else the start country", () => {
		const coaches = [
			{ coachId: 10, clubId: 1 },
			{ coachId: 20, clubId: 2 },
			{ coachId: 30, clubId: null },
			{ coachId: 40, clubId: null },
		];
		expect([...coachCountries(coaches, new Map([[30, 2]]), clubs)]).toEqual([
			[10, "England"],
			[20, "Spain"],
			[30, "Spain"],
			[40, "England"],
		]);
	});

	it("rejects a coach at a club in no league", () => {
		expect(() =>
			coachCountries([{ coachId: 10, clubId: 9 }], new Map(), clubs),
		).toThrow("club 9");
	});
});

/** A plan as one line: sackings | hires (new coaches by number and points) | offers. */
const summary = (p: WindowPlan) =>
	[
		p.sacked.map((x) => `${x.clubId}:${x.reason}`),
		p.hires.map((h) => {
			const coach =
				"new" in h.coach
					? `${h.coach.new.clubKey.split(":").at(-1)}(${h.coach.new.points})`
					: h.coach.coachId;
			return `${h.clubId}<${coach}${h.fromClubId === null ? "" : `@${h.fromClubId}`}`;
		}),
		p.offers.map(
			(o) =>
				`${o.clubId}:${o.kind}${o.replacedCoachId === null ? "" : `:${o.replacedCoachId}`}`,
		),
	]
		.map((part) => part.join(" "))
		.join(" | ");

/** The human leads the tier-2 club 200 (coach 300). */
const withHuman = (points: number) =>
	world().map((s) => (s.clubId === 200 ? { ...s, isHuman: true, points } : s));

describe("the window of England alone", () => {
	// Written down from the code that planned every country apart: a change here would change every
	// career with England alone. `digest` covers 40 seasons, winter and summer.
	const linesOf = (
		seats: WindowSeat[],
		unemployed: { coachId: number; points: number; isHuman?: boolean }[],
		loses: (s: WindowSeat) => boolean = () => true,
	) =>
		(["winter", "summer"] as const).flatMap((window) =>
			Array.from({ length: 40 }, (_, i) =>
				summary(
					plan({
						seasonNo: i + 1,
						window,
						seats,
						unemployed,
						ledger: seats
							.filter(loses)
							.flatMap((s) => losses(s.coachId, s.clubId, 10)),
					}),
				),
			),
		);
	const digest = (lines: string[]) => hashString(lines.join("\n"));

	it("an employed human: sackings, chain and offers as before", () => {
		const lines = linesOf(withHuman(10_000), [{ coachId: 1, points: 50 }]);
		expect(lines[6]).toBe(
			"101:losses 202:losses 205:losses 402:losses | 402<605@505 505<1 | 101:vacancy 202:vacancy 205:vacancy",
		);
		expect(digest(lines)).toBe(3993521168);
	});

	it("an unemployed human: vacancies, else a replace offer, as before", () => {
		const lines = linesOf(
			world(),
			[{ coachId: 1, points: 150, isHuman: true }],
			(s) => s.tier === 1 || s.tier === 4,
		);
		expect(lines[0]).toBe(" |  | 400:replace:500");
		expect(lines[5]).toBe(
			"100:losses 400:losses 404:losses | 100<305@205 205<405@305 305<505@405 405<605@505 505<31(1.1666666666666667) | 400:vacancy 404:vacancy",
		);
		expect(digest(lines)).toBe(3646245809);
	});

	it("new coaches: numbers and points as before", () => {
		const lines = linesOf(
			withHuman(300).map((s) => ({ ...s, points: 1000 / 100 ** s.tier })),
			[],
		);
		expect(lines[2]).toBe(
			"103:losses 105:losses 202:losses 203:losses 305:losses | 103<31(1200) 105<32(1200) 305<33(116.66666666666667) | 202:vacancy 203:vacancy",
		);
		expect(digest(lines)).toBe(581620176);
	});
});

describe("the window of two countries", () => {
	/** The Spanish world: ids 1000 above the English ones, each coach half a point better. */
	const spain = world().map((s) => ({
		...s,
		clubId: s.clubId + 1000,
		coachId: s.coachId + 1000,
		points: s.points + 0.5,
	}));
	const england = withHuman(10_000);
	const both = [...england, ...spain];
	const isSpanish = (id: number) => countryOfId(id) === "Spain";
	/** Everybody but the human loses: about lossRunSackChance of tiers 1-4 go. */
	const windowOf = (
		seasonNo: number,
		seats: WindowSeat[],
		over: Partial<Parameters<typeof planCoachWindow>[0]> = {},
	) =>
		plan({
			seasonNo,
			seats,
			ledger: seats
				.filter((s) => !s.isHuman)
				.flatMap((s) => losses(s.coachId, s.clubId, 10)),
			ledgerTiers: new Map(seats.map((s) => [s.clubId, s.tier])),
			unemployed: [
				{ coachId: 1, points: 50 },
				{ coachId: 1001, points: 60 },
			],
			coachCount: 100,
			...over,
		});
	const seasons = Array.from({ length: 30 }, (_, i) => i + 1);

	it("coaches cross the border both ways, nobody is hired twice, every vacancy is filled or offered", () => {
		const crossed = { toSpain: 0, toEngland: 0 };
		for (const seasonNo of seasons) {
			const p = windowOf(seasonNo, both);
			const movers = p.hires.flatMap((h) =>
				"coachId" in h.coach ? [h.coach.coachId] : [],
			);
			expect(new Set(movers).size).toBe(movers.length);
			for (const x of p.sacked) expect(movers).not.toContain(x.coachId);
			const left = [
				...p.sacked.map((x) => x.clubId),
				...p.hires.flatMap((h) => (h.fromClubId === null ? [] : h.fromClubId)),
			];
			expect(
				[
					...p.hires.map((h) => h.clubId),
					...p.offers.map((o) => o.clubId),
				].sort(),
			).toEqual(left.sort());
			// A club is taken only after its coach left it: sacked, or hired earlier in the chain.
			const free = new Set(p.sacked.map((x) => x.clubId));
			for (const h of p.hires) {
				expect(free.has(h.clubId)).toBe(true);
				if (h.fromClubId !== null) free.add(h.fromClubId);
				if (!("coachId" in h.coach)) continue;
				if (isSpanish(h.coach.coachId) === isSpanish(h.clubId)) continue;
				crossed[isSpanish(h.clubId) ? "toSpain" : "toEngland"]++;
			}
		}
		expect(crossed.toSpain).toBeGreaterThan(0);
		expect(crossed.toEngland).toBeGreaterThan(0);
	});

	it("the human is judged once and gets at most 3 offers, from both countries", () => {
		const offered = { England: 0, Spain: 0 };
		let sackings = 0;
		for (const seasonNo of seasons) {
			const p = windowOf(seasonNo, both, {
				ledger: both.flatMap((s) => losses(s.coachId, s.clubId, 10)),
			});
			const own = p.sacked.filter((x) => x.coachId === 300);
			expect(own.length).toBeLessThanOrEqual(1);
			sackings += own.length;
			expect(p.offers.length).toBeLessThanOrEqual(3);
			if (own.length > 0) expect(p.offers).toEqual([]);
			for (const o of p.offers) offered[countryOfId(o.clubId)]++;
		}
		expect(sackings).toBeGreaterThan(0);
		expect(offered.England).toBeGreaterThan(0);
		expect(offered.Spain).toBeGreaterThan(0);
	});

	it("England's sackings are the same with and without Spain, and come first", () => {
		for (const seasonNo of seasons) {
			const alone = windowOf(seasonNo, england).sacked;
			const { sacked } = windowOf(seasonNo, [...spain, ...england]);
			expect(sacked.slice(0, alone.length)).toEqual(alone);
			expect(sacked.slice(alone.length).every((x) => isSpanish(x.clubId))).toBe(
				true,
			);
		}
	});

	it("is the same plan with and without the leagues of the background", () => {
		// Twenty rich clubs of tier 1 whose coaches lose every match.
		const italy = Array.from({ length: 20 }, (_, i) =>
			seat({ clubId: 5000 + i, tier: 1, points: 50_000 + i }),
		);
		const clubs = new Map<number, LeagueClub>([
			...both.map(
				(s) =>
					[s.clubId, { tier: s.tier, country: countryOfId(s.clubId) }] as const,
			),
			...italy.map((s) => [s.clubId, { tier: 1, country: "Italy" }] as const),
		]);
		const idle = { coachId: 1, clubId: null, points: 50 };
		const market = marketOf(clubs, [...italy, ...both, idle]);
		expect(market.coaches).toEqual([...both, idle]);
		expect([...market.clubs.keys()]).toEqual(both.map((s) => s.clubId));
		const seats = market.coaches.flatMap((c) => ("tier" in c ? [c] : []));
		for (const seasonNo of seasons) {
			for (const window of ["winter", "summer"] as const) {
				expect(windowOf(seasonNo, seats, { window })).toEqual(
					windowOf(seasonNo, both, { window }),
				);
			}
		}
		// A coach whose club is in no league is not dropped in silence.
		const lost = { coachId: 9, clubId: 9999, points: 0 };
		expect(marketOf(clubs, [lost]).coaches).toEqual([lost]);
	});

	it("numbers the new coaches along the chain, each mostly from the country of his club", () => {
		// Nobody can be hired: no unemployed, and the lower tiers are far below the medians.
		const poor = (s: WindowSeat) => ({ ...s, points: 1000 / 100 ** s.tier });
		const nationalities: Record<string, (string | null)[]> = {
			England: [],
			Spain: [],
		};
		for (const seasonNo of seasons) {
			const { hires } = windowOf(
				seasonNo,
				[...world().map(poor), ...spain.map(poor)],
				{ unemployed: [], coachCount: 100 * seasonNo },
			);
			hires.forEach((h, i) => {
				if (!("new" in h.coach)) throw new Error("not a new coach");
				expect(h.coach.new.clubKey).toBe(
					`game:7:coach:${100 * seasonNo + i + 1}`,
				);
				nationalities[countryOfId(h.clubId)]?.push(h.coach.new.nationality);
			});
		}
		for (const [country, own] of Object.entries(nationalities)) {
			expect(
				own.filter((x) => x === country).length / own.length,
			).toBeGreaterThan(0.5);
		}
	});

	it("an unemployed human always has an offer from the country of his last club", () => {
		const seats = [...world(), ...spain];
		for (const [coachId, home] of [
			[1, "England"],
			[1001, "Spain"],
		] as const) {
			const kinds = new Set<string>();
			for (const seasonNo of seasons) {
				const p = windowOf(seasonNo, seats, {
					unemployed: [{ coachId, points: 300, isHuman: true }],
					// Only the other country loses matches: hardly any vacancy at home.
					ledger: seats
						.filter((s) => countryOfId(s.clubId) !== home)
						.flatMap((s) => losses(s.coachId, s.clubId, 10)),
				});
				expect(p.offers.length).toBeLessThanOrEqual(3);
				const own = p.offers.filter((o) => countryOfId(o.clubId) === home);
				expect(own.length).toBeGreaterThan(0);
				for (const o of p.offers) {
					kinds.add(`${countryOfId(o.clubId) === home}:${o.kind}`);
					const hire = p.hires.find((h) => h.clubId === o.clubId);
					expect(hire).toBeUndefined();
					// The coach a replace offer displaces did not move in the chain.
					expect(
						p.hires.some(
							(h) =>
								"coachId" in h.coach && h.coach.coachId === o.replacedCoachId,
						),
					).toBe(false);
				}
			}
			expect(kinds).toContain("true:replace");
			expect(kinds).toContain("false:vacancy");
			expect(kinds).not.toContain("false:replace");
		}
	});

	describe("forceOfferFrom (smoke hook)", () => {
		const forced = (
			over: Partial<Parameters<typeof planCoachWindow>[0]> = {},
		) => plan({ seats: both, forceOfferFrom: "Spain", ...over });

		it("sacks an AI coach of his tier there when nothing is vacant and offers his club", () => {
			// Points far below every median.
			const seats = [...withHuman(0), ...spain];
			const base = plan({ seats });
			expect(base.sacked).toEqual([]);
			const p = forced({ seats });
			expect(p.sacked).toEqual([
				{ coachId: 1300, clubId: 1200, reason: "random" },
			]);
			expect(p.offers).toEqual([
				{ clubId: 1200, tier: 2, kind: "vacancy", replacedCoachId: null },
			]);
			expect(p.hires).toEqual([]);
		});

		it("never sacks the human, keeps the other sackings and the limit of 3", () => {
			const ledger = both.flatMap((s) => losses(s.coachId, s.clubId, 10));
			let suppressed = 0;
			for (const points of [0, 10_000]) {
				const seats = [...withHuman(points), ...spain];
				for (const seasonNo of seasons) {
					const base = windowOf(seasonNo, seats, { ledger });
					const p = windowOf(seasonNo, seats, {
						ledger,
						forceOfferFrom: "Spain",
						forceSackHuman: true,
					});
					const ai = base.sacked.filter((x) => x.coachId !== 300);
					suppressed += base.sacked.length - ai.length;
					expect(p.sacked).toEqual(expect.arrayContaining(ai));
					expect(p.sacked.some((x) => x.coachId === 300)).toBe(false);
					expect(p.sacked.length).toBeLessThanOrEqual(ai.length + 1);
					expect(p.offers.length).toBeLessThanOrEqual(3);
					expect(
						p.offers.some((o) => o.kind === "vacancy" && isSpanish(o.clubId)),
					).toBe(true);
				}
			}
			expect(suppressed).toBeGreaterThan(0);
		});

		it("leaves an unemployed human alone", () => {
			const over = {
				seats: [...world(), ...spain],
				unemployed: [{ coachId: 1, points: 300, isHuman: true }],
			};
			expect(forced(over)).toEqual(plan(over));
		});
	});
});

describe("windowLedgerOf (copa-del-rey p1)", () => {
	const match = (
		over: Partial<WindowMatchRow> & Pick<WindowMatchRow, "cup" | "round">,
	): WindowMatchRow => ({
		...row(11, 1, 49, { stage: "cup", opponentClubId: 2 }),
		fixtureId: 1,
		...over,
	});
	const tiers = new Map([
		[1, 1],
		[2, 2],
	]);
	const upset = (rows: WindowMatchRow[], winners: [number, number][] = []) =>
		windowInputs(
			[seat({ clubId: 1, tier: 1, coachId: 11 })],
			windowLedgerOf(rows, new Map(winners)),
			tiers,
		).get(11)?.cupUpset;
	const leg1 = match({ cup: COPA_DEL_REY_ID, round: 7, score: 0 });
	const leg2 = match({
		cup: COPA_DEL_REY_ID,
		round: 8,
		fixtureId: 2,
		step: 53,
		score: 1,
	});

	it("a semi-final is judged by the winner of the tie, not by a leg", () => {
		// The first leg lost to a lower league, the tie won.
		expect(upset([leg1, leg2], [[2, 1]])).toBe(false);
		expect(upset([leg1])).toBe(false);
		// The second leg won, the tie lost.
		expect(upset([leg1, leg2], [[2, 2]])).toBe(true);
		expect(() => upset([leg1, leg2])).toThrow(/tie winner/);
	});

	it("a defeat in a super cup is no upset (super-cups p1)", () => {
		const lost = [
			match({ cup: COMMUNITY_SHIELD_ID, round: 1, step: 0, score: 0 }),
			match({ cup: SUPERCOPA_ID, round: 1, step: 20, score: 0 }),
			match({ cup: SUPERCOPA_ID, round: 2, step: 27, score: 0.25 }),
		];
		expect(windowLedgerOf(lost, new Map())).toEqual([]);
		expect(upset(lost)).toBe(false);
		expect(
			upset([...lost, match({ cup: FA_CUP_ID, round: 8, score: 0 })]),
		).toBe(true);
	});

	it("leaves single matches and the league as they are", () => {
		expect(upset([match({ cup: COPA_DEL_REY_ID, round: 6, score: 0 })])).toBe(
			true,
		);
		expect(upset([match({ cup: FA_CUP_ID, round: 8, score: 0.25 })])).toBe(
			true,
		);
		const league = row(11, 1, 5);
		expect(
			windowLedgerOf(
				[{ ...league, fixtureId: 3, cup: null, round: 7 }],
				new Map(),
			),
		).toEqual([league]);
	});

	/** The winter window of two seats, clubs 1 (tier 1) and 2 (tier 2), after a semi-final between them. */
	const windowOf = (
		legs: { round: number; home: [number, number]; away: [number, number] }[],
	) => {
		const answer = (text: string, params: unknown[]): unknown[] => {
			if (text.includes("select distinct f.home_club_id as club_id")) {
				return [
					{ club_id: 1, tier: 1, league_api_id: 140 },
					{ club_id: 2, tier: 2, league_api_id: 141 },
				];
			}
			if (text.includes("select id as coach_id")) {
				return [1, 2].map((club) => ({
					coach_id: club + 10,
					club_id: club,
					is_human: false,
					points: 100,
				}));
			}
			if (text.includes("from dugout_game_coach_match")) {
				return legs.flatMap(({ round, home, away }) =>
					[[home, away] as const, [away, home] as const].map(
						([own, other]) => ({
							coach_id: own[0] + 10,
							club_id: own[0],
							step: round,
							score: own[1] > other[1] ? 1 : own[1] < other[1] ? 0 : 0.5,
							stage: "cup",
							opponent_club_id: other[0],
							fixture_id: round,
							cup: COPA_DEL_REY_ID,
							round,
						}),
					),
				);
			}
			if (text.includes("left join dugout_game_result")) {
				return legs
					.filter((l) => l.round === params.at(-1))
					.map(({ round, home, away }) => ({
						fixture_id: round,
						home_club_id: home[0],
						away_club_id: away[0],
						home_goals: home[1],
						away_goals: away[1],
						home_pens: null,
						away_pens: null,
					}));
			}
			if (text.includes("select gc.competition_season_id")) {
				return [{ competition_season_id: 900 }];
			}
			if (text.includes("from dugout_game_coach_spell")) return [];
			throw new Error(`unexpected query: ${text}`);
		};
		const tx = {
			execute: async (q: SQL) => {
				const { sql: text, params } = new PgDialect().sqlToQuery(q);
				return answer(text, params);
			},
		} as unknown as Parameters<typeof runCoachWindow>[0];
		return runCoachWindow(tx, 1, 1, "winter", { position: 32 });
	};

	it("the window itself judges a semi-final by both legs", async () => {
		// Club 1 loses the first leg 0-1 and wins the tie 3-1.
		const through = await windowOf([
			{ round: 7, home: [1, 0], away: [2, 1] },
			{ round: 8, home: [2, 0], away: [1, 3] },
		]);
		expect(through.atRisk.cupUpset).toBe(0);
		// It loses the first leg 0-2, wins the second one 1-0 and is out.
		const out = await windowOf([
			{ round: 7, home: [1, 0], away: [2, 2] },
			{ round: 8, home: [2, 0], away: [1, 1] },
		]);
		expect(out.atRisk.cupUpset).toBe(1);
	});
});
