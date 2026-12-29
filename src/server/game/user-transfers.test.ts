import superjson from "superjson";
import { describe, expect, it } from "vitest";

import {
	ATTRIBUTE_IDS,
	type PlayerAttributes,
	type PlayerAttributeValues,
	type Position,
} from "~/engine/attributes";
import {
	buyersFor,
	marketFor,
	progressOf,
	purchaseReserve,
	TRANSFERS,
	type TransferClub,
	type TransferInput,
} from "~/engine/transfers";
import {
	decideKeep,
	decidePurchase,
	decideSale,
	listedPlayerIds,
	marketLists,
	type OpenRequest,
	openWindowOf,
	requestQueue,
	type TradeState,
	tradeBlock,
	tradesLeft,
} from "./user-transfers";

const player = (
	playerId: number,
	clubId: number,
	position: Position,
	overall: number,
): PlayerAttributes => ({
	playerId,
	name: `P${playerId}`,
	clubId,
	position,
	minutes: 0,
	attack: overall,
	creativity: overall,
	defense: overall,
	goalkeeping: overall,
	discipline: overall,
	overall,
	potential: overall + 10,
	heightCm: null,
	values: Object.fromEntries(
		[...ATTRIBUTE_IDS, "class"].map((id) => [id, overall]),
	) as PlayerAttributeValues,
});

const POSITIONS: [Position, number][] = [
	["Goalkeeper", 3],
	["Defender", 9],
	["Midfielder", 9],
	["Attacker", 6],
];

/** 27 players with ids from clubId x 100, overalls spread upwards from `base`. */
const squadOf = (clubId: number, base: number): PlayerAttributes[] =>
	POSITIONS.flatMap(([position, n]) =>
		Array.from({ length: n }, () => position),
	).map((position, i) =>
		player(clubId * 100 + i, clubId, position, base + ((i * 7) % 13)),
	);

const clubOf = (clubId: number, tier: number, points = 5000): TransferClub => ({
	clubId,
	coachId: clubId + 1000,
	tier,
	points,
	formation: "4-4-2",
});

// The user holds club 1; clubs 2 and 3 are AI clubs of his league, 4 of the league above. His stars:
const [A, B, C] = [190, 191, 192];
const stars = [
	player(A, 1, "Midfielder", 72),
	player(B, 1, "Attacker", 70),
	player(C, 1, "Defender", 68),
];
const squads = new Map([
	[1, [...squadOf(1, 50), ...stars]],
	[2, squadOf(2, 51)],
	[3, squadOf(3, 52)],
	[4, squadOf(4, 56)],
]);
const ages = new Map(
	[...squads.values()]
		.flat()
		.map((p) => [p.playerId, p.playerId % 2 === 0 ? 20 : 26]),
);
const user = clubOf(1, 2, 1000);
const input: TransferInput = {
	window: "winter",
	clubs: [clubOf(2, 2), clubOf(3, 2), clubOf(4, 1)],
	squads,
	ages,
	injuredIds: new Set(),
	floors: { 1: 64, 2: 52 },
};
const request = (playerId: number, marketValue: number): OpenRequest => ({
	playerId,
	marketValue,
	cost: marketValue * 0.2,
});
const state = (over: Partial<TradeState> = {}): TradeState => ({
	input,
	user,
	waiting: [],
	...over,
});
const waitingFor = (open: OpenRequest[], i: TransferInput = input) =>
	requestQueue(open, i, user).waiting;
/** The window after the user sold `sold` to club 3. */
const afterSale = (sold: number, exempt: number[] = []): TransferInput => ({
	...input,
	progress: progressOf(
		[{ playerId: sold, fromClubId: 1, toClubId: 3 }],
		new Set(exempt),
	),
});
const saleOf = (i: TransferInput, playerId: number, onRequest = false) => {
	const [best] = buyersFor(i, user, playerId, { onRequest });
	if (!best) throw new Error(`nobody buys ${playerId}`);
	return { playerId, clubId: best.toClubId, income: best.income };
};
const offers = marketFor(input, user);
const offer = offers[0];
if (!offer) throw new Error("nobody is for sale");
const purchase = { playerId: offer.playerId, price: offer.price };

describe("openWindowOf", () => {
	it("open only at the window's position: 0 and 1 are the summer, any other the winter", () => {
		expect(openWindowOf(0, 0)).toBe("summer");
		expect(openWindowOf(1, 0)).toBeNull();
		expect(openWindowOf(0, null)).toBeNull();
		expect(openWindowOf(1, 1)).toBe("summer");
		expect(openWindowOf(32, 32)).toBe("winter");
		expect(openWindowOf(34, 34)).toBe("winter");
		expect(openWindowOf(33, 32)).toBeNull();
		expect(openWindowOf(1, null)).toBeNull();
	});
});

describe("tradeBlock", () => {
	it("gives the first reason in order", () => {
		const facts = {
			offersPending: true,
			live: true,
			clubId: null as number | null,
			window: null as "winter" | null,
		};
		expect(tradeBlock(facts, 1)).toBe("offersPending");
		facts.offersPending = false;
		expect(tradeBlock(facts, 1)).toBe("matchInProgress");
		facts.live = false;
		expect(tradeBlock(facts, 1)).toBe("unemployed");
		facts.clubId = 1;
		expect(tradeBlock(facts, 1)).toBe("transferWindowClosed");
		facts.window = "winter";
		expect(tradeBlock(facts, 1)).toBe("transferRequestsPending");
		expect(tradeBlock(facts, 0)).toBeNull();
	});
});

describe("requestQueue", () => {
	it("settles the most valuable first, ties by player id", () => {
		const open = [request(C, 10), request(B, 30), request(A, 30)];
		expect(waitingFor(open).map((r) => r.playerId)).toEqual([A, B, C]);
	});

	it("lapses only the requests at the head that no club can buy", () => {
		// A and C are injured: nobody buys them; C is behind B and waits for his turn.
		const hurt = { ...input, injuredIds: new Set([A, C]) };
		const open = [request(A, 30), request(B, 20), request(C, 10)];
		const { lapsed, waiting } = requestQueue(open, hurt, user);
		expect(lapsed).toEqual([request(A, 30)]);
		expect(waiting.map((r) => r.playerId)).toEqual([B, C]);
		expect(waiting[0]?.buyers.length).toBeGreaterThan(0);
		expect(waiting[1]?.buyers).toEqual([]);
	});

	it("lapses everything when nobody can buy", () => {
		const { lapsed, waiting } = requestQueue(
			[request(A, 30), request(B, 20)],
			{ ...input, clubs: [] },
			user,
		);
		expect(lapsed).toHaveLength(2);
		expect(waiting).toEqual([]);
	});
});

describe("decidePurchase", () => {
	it("buys at the price seen", () => {
		const bought = decidePurchase(state(), purchase);
		expect(bought).toMatchObject({
			ok: true,
			move: { ...purchase, toClubId: 1, buyerCoachId: user.coachId },
		});
		expect(bought).not.toHaveProperty("move.wantsAway");
	});

	it("refuses in order: requests, limit, squad, player, price, balance", () => {
		const bought = progressOf([{ playerId: 1, fromClubId: 2, toClubId: 1 }]);
		const full = Array.from({ length: TRANSFERS.squad.max }, (_, i) =>
			player(9000 + i, 1, "Midfielder", 50),
		);
		const poor = {
			...user,
			points: purchase.price + purchaseReserve(user.tier) - 0.001,
		};
		const codeOf = (s: TradeState, c = purchase) => {
			const d = decidePurchase(s, c);
			return d.ok ? null : d.code;
		};
		const big = { ...input, squads: new Map(squads).set(1, full) };
		const waiting = waitingFor([request(A, 30)]);
		expect(
			codeOf({ input: { ...big, progress: bought }, user: poor, waiting }),
		).toBe("transferRequestsPending");
		expect(
			codeOf(state({ input: { ...big, progress: bought }, user: poor })),
		).toBe("transferLimit");
		expect(codeOf(state({ input: big, user: poor }))).toBe(
			"transferSquadBounds",
		);
		const wrong = { playerId: A, price: 1 };
		expect(codeOf(state({ user: poor }), wrong)).toBe("transferNotPossible");
		expect(
			codeOf(state({ user: poor }), {
				...purchase,
				price: purchase.price + 1e-9,
			}),
		).toBe("transferTermsChanged");
		expect(codeOf(state({ user: poor }))).toBe("transferTooExpensive");
	});

	it("takes a balance of the price and the reserve, and a price sent through JSON", () => {
		const exact = {
			...user,
			// 1e-9: the sum of two doubles does not subtract back exactly.
			points: purchase.price + purchaseReserve(user.tier) + 1e-9,
		};
		const sent = superjson.parse<typeof purchase>(
			superjson.stringify(purchase),
		);
		expect(decidePurchase(state({ user: exact }), sent).ok).toBe(true);
	});
});

describe("decideSale", () => {
	it("sells to the chosen club for the income seen, once in the winter", () => {
		const sale = saleOf(input, A);
		expect(decideSale(state(), sale)).toMatchObject({
			ok: true,
			onRequest: false,
			move: { playerId: A, fromClubId: 1, toClubId: sale.clubId },
		});
		expect(decideSale(state({ input: afterSale(B) }), sale)).toEqual({
			ok: false,
			code: "transferLimit",
		});
	});

	it("a sale on request neither needs nor uses the limit", () => {
		// B was sold in an ordinary sale: the limit is used up, A still goes on request.
		const used = afterSale(B);
		const waiting = waitingFor([request(A, 30)], used);
		const sale = saleOf(used, A, true);
		expect(decideSale({ input: used, user, waiting }, sale)).toMatchObject({
			ok: true,
			onRequest: true,
		});
		// B went on request: the one ordinary sale is still there.
		const exempt = afterSale(B, [B]);
		expect(tradesLeft("winter", exempt.progress, 1).sales.left).toBe(1);
		expect(
			decideSale(state({ input: exempt }), saleOf(exempt, A)),
		).toMatchObject({ ok: true, onRequest: false });
	});

	it("only the first request can be sold while requests wait", () => {
		const waiting = waitingFor([request(A, 30), request(B, 20)]);
		const second = saleOf(input, B, true);
		const other = saleOf(input, C);
		for (const sale of [second, other]) {
			expect(decideSale(state({ waiting }), sale)).toEqual({
				ok: false,
				code: "transferRequestsPending",
			});
		}
		expect(decideSale(state({ waiting }), saleOf(input, A, true)).ok).toBe(
			true,
		);
	});

	it("refuses in order: squad bounds, club, income", () => {
		const small = (squads.get(1) ?? []).slice(-TRANSFERS.squad.min);
		const sale = saleOf(input, A);
		const code = (s: TradeState, c: typeof sale) => {
			const d = decideSale(s, c);
			return d.ok ? null : d.code;
		};
		expect(
			code(
				state({ input: { ...input, squads: new Map(squads).set(1, small) } }),
				{ ...sale, clubId: 99 },
			),
		).toBe("transferSquadBounds");
		expect(code(state(), { ...sale, clubId: 99, income: 0 })).toBe(
			"transferNotPossible",
		);
		expect(code(state(), { ...sale, playerId: 200 })).toBe(
			"transferNotPossible",
		);
		expect(code(state(), { ...sale, income: sale.income + 1 })).toBe(
			"transferTermsChanged",
		);
	});
});

describe("decideKeep", () => {
	const waiting = waitingFor([request(A, 30), request(B, 20)]);
	const keep = (points: number, playerId: number, cost: number) => {
		const d = decideKeep(
			{ user: { ...user, points }, waiting },
			{ playerId, cost },
		);
		return d.ok ? d.request.playerId : d.code;
	};

	it("keeps the first requester at the stored cost, down to a zero balance", () => {
		expect(keep(6, A, 6)).toBe(A);
	});

	it("refuses in order: no request, not his turn, cost, balance", () => {
		expect(keep(0, C, 1)).toBe("transferNotPossible");
		expect(keep(0, B, 1)).toBe("transferRequestsPending");
		expect(keep(0, A, 1)).toBe("transferTermsChanged");
		expect(keep(5.99, A, 6)).toBe("transferTooExpensive");
	});
});

describe("marketLists", () => {
	const waiting = waitingFor([request(A, 30), request(B, 10000)]);
	const lists = marketLists(state({ waiting }), new Map([[4, "Four"]]));

	it("sends stars and never the raw potential", () => {
		const sent = superjson.stringify(lists);
		expect(sent).not.toMatch(/"potential"\s*:/);
		expect(sent).toContain('"potentialStars"');
		expect(lists.market.some((p) => p.potentialStars !== null)).toBe(true);
		expect(
			lists.squad.every((p) => (p.potentialStars === null) === (p.age === 26)),
		).toBe(true);
	});

	it("carries the nationality of every listed player, null without one", () => {
		const named = marketLists(
			state({ waiting }),
			new Map(),
			new Map([[A, "Poland"]]),
		);
		const all = [
			...named.requests.map((r) => r.player),
			...named.market,
			...named.squad,
		];
		expect(all.some((p) => p.playerId === A)).toBe(true);
		for (const p of all) {
			expect(p.nationality).toBe(p.playerId === A ? "Poland" : null);
		}
		expect(lists.squad.every((p) => p.nationality === null)).toBe(true);
	});

	it("carries the country of every listed club, null without one", () => {
		const withCountries = marketLists(
			state({ waiting }),
			new Map(),
			new Map(),
			new Map([
				[2, { country: "England" as const }],
				[4, { country: "Spain" as const }],
			]),
		);
		const clubs = [
			...withCountries.market,
			...withCountries.requests.flatMap((r) => r.clubs),
			...withCountries.squad.flatMap((p) => p.clubs),
		];
		const expected: Record<number, string | null> = {
			2: "England",
			4: "Spain",
		};
		expect(clubs.some((c) => c.clubId === 4)).toBe(true);
		for (const c of clubs) {
			expect(c.country).toBe(expected[c.clubId] ?? null);
		}
		expect(lists.market.every((p) => p.country === null)).toBe(true);
	});

	it("lists nobody listedPlayerIds leaves out", () => {
		const shown = [
			...lists.requests.map((r) => r.player),
			...lists.market,
			...lists.squad,
		].map((p) => p.playerId);
		expect(new Set(listedPlayerIds(state({ waiting })))).toEqual(
			new Set(shown),
		);
	});

	it("shows what can happen now: offers, buyers, requests in order and the trades left", () => {
		expect(lists.market).toHaveLength(offers.length);
		expect(
			lists.requests.map((r) => [r.player.playerId, r.affordable]),
		).toEqual([
			[B, false],
			[A, true],
		]);
		expect(lists.trades?.purchases).toEqual({ left: 1, max: 1 });
		const star = lists.squad.find((p) => p.playerId === A);
		expect(star?.starter).toBe(true);
		expect(star?.clubs.map((c) => c.clubId)).toEqual(
			buyersFor(input, user, A, { onRequest: false }).map((b) => b.toClubId),
		);
		expect(star?.clubs.find((c) => c.clubId === 4)?.clubName).toBe("Four");
		expect(lists.weakestStarters.Goalkeeper).toBeGreaterThan(0);
	});
});
