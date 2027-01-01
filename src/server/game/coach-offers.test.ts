import { describe, expect, it } from "vitest";

import { hiringChain, newCoachPoints } from "~/engine/coach-market";
import {
	chainCandidates,
	chooseOffer,
	decisionMoved,
	humanMoveEntries,
	nextMoveSeq,
	type PendingOffer,
	remainingVacancies,
} from "./coach-offers";

const offer = (
	over: Partial<PendingOffer> & { clubId: number; tier: number },
): PendingOffer => ({
	seasonNo: 2,
	window: "winter",
	kind: "vacancy",
	replacedCoachId: null,
	createdPosition: 27,
	...over,
});

const pending = [
	offer({ clubId: 12, tier: 2 }),
	offer({ clubId: 5, tier: 1 }),
	offer({ clubId: 30, tier: 3 }),
];

describe("chooseOffer", () => {
	it("accepts an offered club only", () => {
		expect(chooseOffer(pending, true, { accept: 12 })).toEqual({
			ok: true,
			accepted: pending[0],
		});
		expect(chooseOffer(pending, true, { accept: 99 })).toEqual({
			ok: false,
			code: "offerNotFound",
		});
	});

	it("declines all only with a club", () => {
		expect(chooseOffer(pending, true, { declineAll: true })).toEqual({
			ok: true,
			accepted: null,
		});
		expect(chooseOffer(pending, false, { declineAll: true })).toEqual({
			ok: false,
			code: "offerRequired",
		});
	});

	it("refuses without a pending offer (a repeated decision)", () => {
		expect(chooseOffer([], true, { declineAll: true })).toEqual({
			ok: false,
			code: "offerNotFound",
		});
		expect(chooseOffer([], false, { accept: 12 })).toEqual({
			ok: false,
			code: "offerNotFound",
		});
	});
});

describe("remainingVacancies", () => {
	it("declining all leaves every offered vacancy to the chain, in chain order", () => {
		expect(
			remainingVacancies({
				pending,
				accepted: null,
				humanClub: { clubId: 40, tier: 3 },
			}),
		).toEqual([
			{ clubId: 5, tier: 1 },
			{ clubId: 12, tier: 2 },
			{ clubId: 30, tier: 3 },
		]);
	});

	it("accepting opens the human's former club and keeps the other offers open", () => {
		expect(
			remainingVacancies({
				pending,
				accepted: pending[0] as PendingOffer,
				humanClub: { clubId: 40, tier: 3 },
			}),
		).toEqual([
			{ clubId: 5, tier: 1 },
			{ clubId: 30, tier: 3 },
			{ clubId: 40, tier: 3 },
		]);
	});

	it("an unemployed human accepting a replace offer opens nothing", () => {
		const replace = offer({
			clubId: 7,
			tier: 1,
			kind: "replace",
			replacedCoachId: 70,
		});
		expect(
			remainingVacancies({
				pending: [replace],
				accepted: replace,
				humanClub: null,
			}),
		).toEqual([]);
	});

	it("vacancies with a replace offer at home: only the vacancies stay open", () => {
		const home = offer({
			clubId: 50,
			tier: 4,
			kind: "replace",
			replacedCoachId: 70,
		});
		const abroad = [
			offer({ clubId: 90, tier: 4 }),
			offer({ clubId: 91, tier: 4 }),
		];
		const open = (accepted: PendingOffer | null) =>
			remainingVacancies({
				pending: [...abroad, home],
				accepted,
				humanClub: null,
			}).map((v) => v.clubId);
		expect(open(home)).toEqual([90, 91]);
		// The coach of the home club keeps his job.
		expect(open(abroad[0] as PendingOffer)).toEqual([91]);
	});
});

describe("decisionMoved", () => {
	it("holds every coach of the window, the displaced coach and the human", () => {
		const replace = offer({
			clubId: 7,
			tier: 1,
			kind: "replace",
			replacedCoachId: 70,
		});
		expect([...decisionMoved([3, 4, 3], replace, 1)].sort()).toEqual([
			1, 3, 4, 70,
		]);
		expect([...decisionMoved([], null, 1)]).toEqual([1]);
	});
});

describe("move entries", () => {
	it("continue the window's seq", () => {
		expect(nextMoveSeq(null)).toBe(1);
		expect(nextMoveSeq(6)).toBe(7);
	});

	it("an employed human is poached from his club", () => {
		expect(
			humanMoveEntries({
				humanCoachId: 1,
				accepted: pending[0] as PendingOffer,
				fromClubId: 40,
			}),
		).toEqual([
			{
				coachId: 1,
				clubId: 12,
				kind: "hired",
				source: "poached",
				fromClubId: 40,
			},
		]);
	});

	it("a replace offer sacks the displaced coach first, then hires the unemployed human", () => {
		expect(
			humanMoveEntries({
				humanCoachId: 1,
				accepted: offer({
					clubId: 7,
					tier: 1,
					kind: "replace",
					replacedCoachId: 70,
				}),
				fromClubId: null,
			}),
		).toEqual([
			{ coachId: 70, clubId: 7, kind: "sacked", reason: "replaced" },
			{
				coachId: 1,
				clubId: 7,
				kind: "hired",
				source: "unemployed",
				fromClubId: null,
			},
		]);
	});
});

describe("the chain of the decision", () => {
	const league = (tier: number, country: "England" | "Spain" | "Italy") => ({
		tier,
		country,
	});
	const clubs = new Map([
		[1, league(1, "England")],
		[2, league(2, "England")],
		[3, league(2, "England")],
		[11, league(1, "Spain")],
		[12, league(2, "Spain")],
		[13, league(1, "Spain")],
	]);
	const coach = (coachId: number, clubId: number | null, points: number) => ({
		coachId,
		clubId,
		points,
		isHuman: coachId === 100,
	});
	// The human (100) leads club 3; club 1 was offered to him. 40 and 50 lost their clubs before.
	const coaches = [
		coach(100, 3, 500),
		coach(20, 2, 300),
		coach(40, null, 200),
		coach(50, null, 9000),
		coach(110, 11, 8000),
		coach(120, 12, 7000),
	];
	it("takes candidates and medians of every country, never the human", () => {
		const { unemployed, employed, tierMedians } = chainCandidates(
			coaches,
			clubs,
		);
		expect(unemployed).toEqual([
			{ coachId: 40, points: 200 },
			{ coachId: 50, points: 9000 },
		]);
		expect(employed.map((c) => c.coachId)).toEqual([100, 20, 110, 120]);
		expect(tierMedians).toEqual({ 1: 8000, 2: 500 });
		expect(
			chainCandidates(
				coaches.map((c) => (c.coachId === 40 ? { ...c, isHuman: true } : c)),
				clubs,
			).unemployed,
		).toEqual([{ coachId: 50, points: 9000 }]);
		expect(() => chainCandidates([coach(1, 99, 0)], clubs)).toThrow("club 99");
	});

	it("leaves the coaches of a background league out of the candidates and medians", () => {
		const wide = new Map([...clubs, [70, league(1, "Italy")] as const]);
		expect(chainCandidates([coach(700, 70, 99_999), ...coaches], wide)).toEqual(
			chainCandidates(coaches, clubs),
		);
	});

	const decide = (accepted: PendingOffer | null, pending: PendingOffer[]) =>
		hiringChain({
			vacancies: remainingVacancies({
				pending,
				accepted,
				humanClub: { clubId: 3, tier: 2 },
			}),
			...chainCandidates(
				// After the decision's own moves: the human holds the club he took.
				coaches.map((c) =>
					c.isHuman && accepted ? { ...c, clubId: accepted.clubId } : c,
				),
				clubs,
			),
			newCoachPoints,
			moved: decisionMoved([], accepted, 100),
		}).map((h) => [h.clubId, h.coachId, h.from]);

	// Clubs 1 and 13 have no coach: both were offered to the human.
	const offers = [
		offer({ clubId: 1, tier: 1 }),
		offer({ clubId: 13, tier: 1 }),
	];

	it("declining offers of two countries fills both vacancies from the whole world", () => {
		expect(decide(null, offers)).toEqual([
			[1, 50, "unemployed"],
			// Poached from the Spanish tier 2: his club is filled in the same chain.
			[13, 120, { clubId: 12 }],
			[12, 40, "unemployed"],
		]);
	});

	it("leaving England for Spain opens the English club beside the vacancies left", () => {
		const accepted = offers[1] as PendingOffer;
		expect(decide(accepted, offers)).toEqual([
			[1, 50, "unemployed"],
			[3, 40, "unemployed"],
		]);
		// The other way round: he takes the English club, the Spanish vacancy stays open.
		expect(decide(offers[0] as PendingOffer, offers)).toEqual([
			[13, 50, "unemployed"],
			[3, 40, "unemployed"],
		]);
	});
});
