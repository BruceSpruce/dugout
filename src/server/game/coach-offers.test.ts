import { describe, expect, it } from "vitest";

import {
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
