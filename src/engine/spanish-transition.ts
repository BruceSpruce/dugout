// The end of a season in Spain (RFEF rules of 2024/25): who goes up and down, the two-legged
// play-offs, the reserve teams and the regional groups of the next season.
//
// Reserve teams: a reserve team may reach a tier only when its senior team (the nearest one above
// it in the club) plays higher still next season, and a reserve team goes down when its senior team
// comes down to its tier. So everything is worked out from the top tier down: the senior team's
// next tier is known before its reserve team is looked at. After the last round some seniors still
// have play-offs ahead; `decideTables` settles what does not depend on them, and both the play-off
// pairs and the final transition start from it, so they cannot disagree.
// Pure module: no imports outside src/engine/.

import { CAREER_LEAGUES } from "./career-leagues";
import { assignGroups, type GeoPoint } from "./geo-groups";
import { shuffled } from "./league-cup";
import { deriveSeed } from "./live-match";
import { createRng, hashString, type Rng } from "./rng";
import type {
	CareerLeagueId,
	ClubMove,
	PlayoffPair,
} from "./season-transition";
import type { Tier } from "./tier-strength";

export type SpanishRules = {
	/** Clubs per league. */
	size: number;
	/** Places from the top of a league that go up directly. */
	promoted: number;
	/** Places (1-based, inclusive) playing off for promotion. */
	playoff?: [from: number, to: number];
	/** Promotions through the play-offs, over the whole tier. */
	playoffPromoted: number;
	/** Promotions of the best clubs in the place after the direct ones, over the whole tier. */
	bestNext: number;
	/** Places from the bottom of a league that go down. */
	relegated: number;
	/** The place whose worst four clubs of the tier play off against relegation: two go down. */
	playout?: [from: number, to: number];
};

/**
 * Per tier; the places count without the reserve teams that may not go up or are pulled down. Every
 * boundary moves the same number of clubs both ways: 3, 4, 10 and 27.
 */
export const SPANISH_RULES: Record<Tier, SpanishRules> = {
	1: { size: 20, promoted: 0, playoffPromoted: 0, bestNext: 0, relegated: 3 },
	2: {
		size: 22,
		promoted: 2,
		playoff: [3, 6],
		playoffPromoted: 1,
		bestNext: 0,
		relegated: 4,
	},
	3: {
		size: 20,
		promoted: 1,
		playoff: [2, 5],
		playoffPromoted: 2,
		bestNext: 0,
		relegated: 5,
	},
	4: {
		size: 18,
		promoted: 1,
		playoff: [2, 5],
		playoffPromoted: 5,
		bestNext: 0,
		relegated: 5,
		playout: [13, 13],
	},
	5: { size: 18, promoted: 5, playoffPromoted: 0, bestNext: 2, relegated: 0 },
};

const TIERS: readonly Tier[] = [1, 2, 3, 4, 5];

/** The pool: no tier below it, so here a reserve team may play beside its senior team. */
const LOWEST_TIER = 5;

/** League holding the play-out against relegation, a competition of its own. */
export const PLAYOUT_HOST: CareerLeagueId = 875;

const leaguesOfTier = (tier: Tier): CareerLeagueId[] =>
	CAREER_LEAGUES.filter((l) => l.country === "Spain" && l.tier === tier).map(
		(l) => l.leagueApiId as CareerLeagueId,
	);

/** A club's row of a final table (a TableRow of club-strength.ts fits). */
export type SpanishTableRow = {
	clubId: number;
	points: number;
	goalDiff: number;
	goalsFor: number;
};

export type SpanishInput = {
	/** Final table of every Spanish league by league id, champion first. */
	tables: Readonly<Record<number, readonly SpanishTableRow[]>>;
	/** Reserve team → the nearest senior team of its club, by club id. */
	seniors: ReadonlyMap<number, number>;
	/** Where every club of the tables plays, by club id. */
	locations: ReadonlyMap<number, GeoPoint>;
	/** Fixed centre of every league of tiers 3 to 5, by league id. */
	centres: Readonly<Record<number, GeoPoint>>;
	seed: number;
};

/**
 * Level after extra time of the second leg: "seed" = the higher placed club goes through, which is
 * the home club of the second leg; "penalties" = a shootout.
 */
export type SpanishTieBreak = "seed" | "penalties";

/** A two-legged tie; `home` and `away` are those of the first leg, the second one swaps them. */
export type SpanishTie = PlayoffPair & {
	kind: "semi" | "final" | "playout";
	/** League whose play-off (or, for kind "playout", play-out) competition holds the tie. */
	hostLeagueId: CareerLeagueId;
	tieBreak: SpanishTieBreak;
};

/** Club ids that won their tie, per stage, in any order. */
export type SpanishOutcomes = {
	semis: readonly number[];
	finals: readonly number[];
	playout: readonly number[];
};

export type BlockedReserve = {
	clubId: number;
	leagueApiId: CareerLeagueId;
	seniorClubId: number;
	/** What the senior team cost it: a direct promotion, a play-off place or a play-off it had won. */
	lost: "promotion" | "playoffPlace" | "playoffWin";
};

export type DraggedReserve = {
	clubId: number;
	leagueApiId: CareerLeagueId;
	seniorClubId: number;
};

export type SpanishTransition = {
	/** Clubs of every Spanish league next season, by ascending club id. */
	leagues: Record<number, number[]>;
	/**
	 * Clubs changing their tier, by the league left (top tier first), then by final table place;
	 * "playoff" also for a club that takes the place of a play-off winner who may not go up. A club
	 * changing only its group is not here: read its league from `leagues`.
	 */
	moves: ClubMove[];
	/** Reserve teams that missed a promotion because of their senior team, in the order of moves. */
	blocked: BlockedReserve[];
	/** Reserve teams sent down because their senior team came down to their tier. */
	dragged: DraggedReserve[];
};

/** A club in its final table. */
type Entry = {
	clubId: number;
	leagueApiId: CareerLeagueId;
	/** Table place, from 1. */
	position: number;
	/** Place without the reserve teams that do not count; set for the play-off clubs only. */
	place: number;
	row: SpanishTableRow;
};

type TierDecision = {
	tier: Tier;
	all: Entry[];
	promoted: Entry[];
	/** By league, then place. */
	playoff: Entry[];
	/** Without the losers of the play-out, still to be played; the dragged ones are in it. */
	relegated: Entry[];
	/** The four clubs of the play-out, best first. */
	playout: Entry[];
	blocked: BlockedReserve[];
	dragged: DraggedReserve[];
};

/** Best points, goal difference and goals first; the club id only makes the order total. */
const byRecord = (a: Entry, b: Entry): number =>
	b.row.points - a.row.points ||
	b.row.goalDiff - a.row.goalDiff ||
	b.row.goalsFor - a.row.goalsFor ||
	a.clubId - b.clubId;

const bySeed = (a: Entry, b: Entry): number =>
	a.place - b.place || byRecord(a, b);

const fail = (message: string): never => {
	throw new Error(`spanish-transition: ${message}`);
};

const rngOf = (seed: number, key: string): Rng =>
	createRng(deriveSeed(seed, hashString(`spanish-transition|${key}`)));

function entriesOf(input: SpanishInput, tier: Tier): Entry[][] {
	const { size } = SPANISH_RULES[tier];
	return leaguesOfTier(tier).map((leagueApiId) => {
		const table = input.tables[leagueApiId];
		if (table?.length !== size) {
			return fail(
				`league ${leagueApiId} needs a table of ${size} clubs, got ${table?.length ?? 0}`,
			);
		}
		return table.map((row, i) => ({
			clubId: row.clubId,
			leagueApiId,
			position: i + 1,
			place: i + 1,
			row,
		}));
	});
}

/** The tiers a club can still play in next season: best and worst case. */
type Range = { best: number; worst: number };

/**
 * What the final tables settle before any play-off: direct promotions, relegations, and who plays
 * off. Top tier first, because a reserve team depends on where its senior team can end up.
 */
function decideTables(input: SpanishInput): TierDecision[] {
	const next = new Map<number, Range>();
	const seniorOf = (clubId: number) => {
		const seniorClubId = input.seniors.get(clubId);
		if (seniorClubId === undefined) return undefined;
		const range = next.get(seniorClubId);
		if (!range) {
			return fail(
				`senior team ${seniorClubId} of club ${clubId} is in no table of its tier or above`,
			);
		}
		return { seniorClubId, range };
	};

	const tables = TIERS.map((tier) => entriesOf(input, tier));
	const ids = tables.flat(2).map((e) => e.clubId);
	if (new Set(ids).size !== ids.length) fail("a club is in two table places");

	return TIERS.map((tier, t) => {
		const rules = SPANISH_RULES[tier];
		const groups = tables[t] as Entry[][];
		const all = groups.flat();
		// Also the start value of seniors beside their reserve teams in the pool.
		for (const e of all) next.set(e.clubId, { best: tier, worst: tier });

		const blocked: BlockedReserve[] = [];
		const dragged: DraggedReserve[] = [];
		const promoted: Entry[] = [];
		const playoff: Entry[] = [];
		/** The best club of every league behind its direct places, with who was passed over for it. */
		const nextBest: { entry: Entry; passed: Entry | undefined }[] = [];
		const direct: Entry[] = [];
		const rests: Entry[][] = [];
		const block = (e: Entry, lost: BlockedReserve["lost"]) => {
			const senior = seniorOf(e.clubId);
			if (!senior) return;
			const { clubId, leagueApiId } = e;
			const { seniorClubId } = senior;
			blocked.push({ clubId, leagueApiId, seniorClubId, lost });
		};
		let overflow = 0;

		for (const table of groups) {
			const down = new Set<number>();
			if (tier < LOWEST_TIER) {
				for (const { clubId, leagueApiId } of table) {
					const senior = seniorOf(clubId);
					if (!senior || senior.range.best < tier) continue;
					down.add(clubId);
					const { seniorClubId } = senior;
					dragged.push({ clubId, leagueApiId, seniorClubId });
				}
			}
			const counted = table.filter((e) => !down.has(e.clubId));

			const [from, to] = rules.playoff ?? [0, -1];
			const up = new Set<number>();
			let directLeft = rules.promoted;
			let playoffLeft = to - from + 1;
			let nextLeft = rules.bestNext > 0 ? 1 : 0;
			let passed: Entry | undefined;
			for (const e of counted) {
				if (directLeft + playoffLeft + nextLeft === 0) break;
				const senior = seniorOf(e.clubId)?.range;
				const allowed = !senior || senior.worst < tier - 1;
				// The senior team can still leave the tier above in its own play-offs.
				const open = !allowed && senior.best < tier - 1;
				if (directLeft > 0) {
					// A direct place cannot wait for those play-offs: an open one is lost as well.
					if (allowed) {
						promoted.push(e);
						up.add(e.clubId);
						directLeft--;
					} else block(e, "promotion");
				} else if (playoffLeft > 0) {
					if (allowed || open) {
						playoff.push({ ...e, place: to - playoffLeft + 1 });
						up.add(e.clubId);
						playoffLeft--;
					} else block(e, "playoffPlace");
				} else if (allowed) {
					nextBest.push({ entry: e, passed });
					nextLeft--;
				} else passed ??= e;
			}
			if (directLeft + playoffLeft + nextLeft > 0) {
				fail(
					`league ${table[0]?.leagueApiId} has too few clubs that may go up`,
				);
			}

			const rest = counted.filter((e) => !up.has(e.clubId));
			const places = Math.max(0, rules.relegated - down.size);
			overflow += Math.max(0, down.size - rules.relegated);
			direct.push(...rest.slice(rest.length - places));
			rests.push(rest);
		}

		// More dragged reserve teams than places in one league: the best relegated clubs of the
		// others stay up instead, so that the tier keeps its size.
		const spared = new Set(
			[...direct]
				.sort(byRecord)
				.slice(0, overflow)
				.map((e) => e.clubId),
		);
		const downIds = new Set([
			...dragged.map((d) => d.clubId),
			...direct.map((e) => e.clubId).filter((id) => !spared.has(id)),
		]);

		// The last club of every league above the ones that go down: place 13 in tier 4.
		const lastOnes = rests.flatMap((rest) =>
			rest.filter((e) => !downIds.has(e.clubId)).slice(-1),
		);

		nextBest.sort((a, b) => byRecord(a.entry, b.entry));
		const bestNext = nextBest.slice(0, rules.bestNext);
		promoted.push(...bestNext.map((n) => n.entry));
		const cut = bestNext.at(-1)?.entry;
		for (const { passed } of nextBest) {
			if (passed && cut && byRecord(passed, cut) < 0)
				block(passed, "promotion");
		}

		const decision: TierDecision = {
			tier,
			all,
			promoted,
			playoff,
			relegated: all.filter((e) => downIds.has(e.clubId)),
			playout: rules.playout ? lastOnes.sort(byRecord).slice(-4) : [],
			blocked,
			dragged,
		};
		const set = (entries: Entry[], best: number, worst: number) => {
			for (const e of entries) next.set(e.clubId, { best, worst });
		};
		set(decision.promoted, tier - 1, tier - 1);
		set(decision.playoff, tier - 1, tier);
		set(decision.relegated, tier + 1, tier + 1);
		set(decision.playout, tier, tier + 1);
		return decision;
	});
}

/** The lower placed club is at home first. */
function seededTie(
	kind: "semi" | "final",
	hostLeagueId: CareerLeagueId,
	a: Entry,
	b: Entry,
	levelPlaces: SpanishTieBreak,
): SpanishTie {
	const [higher, lower] = bySeed(a, b) < 0 ? [a, b] : [b, a];
	return {
		kind,
		hostLeagueId,
		home: lower.clubId,
		away: higher.clubId,
		tieBreak: a.place === b.place ? levelPlaces : "seed",
	};
}

function permutations<T>(items: readonly T[]): T[][] {
	if (items.length === 0) return [[]];
	return items.flatMap((item, i) =>
		permutations(items.filter((_, k) => k !== i)).map((rest) => [
			item,
			...rest,
		]),
	);
}

/** A random opponent for every club of `higher`, with as few ties within one league as possible. */
function drawOpponents(
	higher: readonly Entry[],
	lower: readonly Entry[],
	rng: Rng,
): [Entry, Entry][] {
	let fewest = Number.POSITIVE_INFINITY;
	let draws: Entry[][] = [];
	for (const draw of permutations(lower)) {
		const clashes = draw.filter(
			(e, i) => e.leagueApiId === higher[i]?.leagueApiId,
		).length;
		if (clashes < fewest) {
			fewest = clashes;
			draws = [];
		}
		if (clashes === fewest) draws.push(draw);
	}
	const drawn = draws[Math.floor(rng() * draws.length)] ?? [];
	return higher.map((e, i) => [e, drawn[i] as Entry]);
}

function semisOf({ tier, playoff }: TierDecision, seed: number): SpanishTie[] {
	const leagues = leaguesOfTier(tier);
	const at = (group: number, place: number): Entry =>
		playoff.find(
			(e) => e.leagueApiId === leagues[group] && e.place === place,
		) ?? fail(`no play-off club in place ${place} of league ${leagues[group]}`);
	const host = (group: number) => leagues[group] as CareerLeagueId;

	if (tier === 2) {
		return [
			seededTie("semi", host(0), at(0, 3), at(0, 6), "seed"),
			seededTie("semi", host(0), at(0, 4), at(0, 5), "seed"),
		];
	}
	if (tier === 3) {
		// Two paths across the groups; the league of the group of the second placed club holds each.
		return [[0, 1] as const, [1, 0] as const].flatMap(([own, other]) => [
			seededTie("semi", host(own), at(own, 2), at(other, 5), "seed"),
			seededTie("semi", host(own), at(own, 4), at(other, 3), "seed"),
		]);
	}
	if (tier === 4) {
		const drawn = [[2, 5] as const, [3, 4] as const].map(([high, low]) =>
			drawOpponents(
				leagues.map((_, g) => at(g, high)),
				leagues.map((_, g) => at(g, low)),
				rngOf(seed, `semis|${high}-${low}`),
			),
		);
		return leagues.flatMap((league, g) =>
			drawn.map((pairs) => {
				const [a, b] = pairs[g] as [Entry, Entry];
				return seededTie("semi", league, a, b, "penalties");
			}),
		);
	}
	return [];
}

function playoutOf({ playout }: TierDecision, seed: number): SpanishTie[] {
	const drawn = shuffled(playout, rngOf(seed, "playout"));
	return [0, 2].flatMap((i): SpanishTie[] => {
		const [home, away] = [drawn[i], drawn[i + 1]];
		if (!home || !away) return [];
		return [
			{
				kind: "playout",
				hostLeagueId: PLAYOUT_HOST,
				home: home.clubId,
				away: away.clubId,
				tieBreak: "penalties",
			},
		];
	});
}

/** Throws unless `winners` holds exactly one club of every tie and nobody else. */
function checkWinners(
	stage: string,
	ties: readonly SpanishTie[],
	winners: readonly number[],
): Set<number> {
	const won = new Set(winners);
	for (const { home, away } of ties) {
		if (won.has(home) === won.has(away))
			fail(`${stage} ${home}-${away} needs exactly one winner`);
	}
	if (winners.length !== ties.length)
		fail(`${winners.length} winners for ${ties.length} ties (${stage})`);
	return won;
}

const semiTies = (tiers: readonly TierDecision[], seed: number) =>
	tiers.flatMap((t) => semisOf(t, seed));

function finalTies(
	tiers: readonly TierDecision[],
	semis: readonly SpanishTie[],
	winners: readonly number[],
	seed: number,
): SpanishTie[] {
	const won = checkWinners("semi-final", semis, winners);
	return tiers.flatMap(({ tier, playoff }): SpanishTie[] => {
		const through = playoff.filter((e) => won.has(e.clubId)).sort(bySeed);
		if (tier === 4) {
			const half = through.length / 2;
			return drawOpponents(
				through.slice(0, half),
				through.slice(half),
				rngOf(seed, "finals"),
			).map(([a, b], i) =>
				seededTie(
					"final",
					leaguesOfTier(tier)[i] as CareerLeagueId,
					a,
					b,
					"penalties",
				),
			);
		}
		if (tier !== 2 && tier !== 3) return [];
		return leaguesOfTier(tier).map((host) => {
			const clubs = semis
				.filter((s) => s.hostLeagueId === host)
				.flatMap((s) => [s.home, s.away]);
			const [a, b] = through.filter((e) => clubs.includes(e.clubId));
			if (!a || !b) return fail(`no finalists in league ${host}`);
			return seededTie("final", host, a, b, "seed");
		});
	});
}

/**
 * First-stage ties from the final tables, by tier and host league: the semi-finals of the promotion
 * play-offs (1 path in Segunda, 1 per host league in tier 3, 2 ties per host league in tier 4) and
 * the 2 ties of the play-out.
 */
export function spanishSemis(input: SpanishInput): SpanishTie[] {
	const tiers = decideTables(input);
	return [
		...semiTies(tiers, input.seed),
		...tiers.flatMap((t) => playoutOf(t, input.seed)),
	];
}

/**
 * The finals: 1 per host league of tiers 2 to 4. `winners` = the clubs that won their semi-final
 * (without the play-out). In tier 4 the five higher placed winners meet the five lower placed ones,
 * so a finalist can come from the semi-finals of another host league.
 */
export function spanishFinals(
	input: SpanishInput,
	winners: readonly number[],
): SpanishTie[] {
	const tiers = decideTables(input);
	const semis = semiTies(tiers, input.seed);
	return finalTies(tiers, semis, winners, input.seed);
}

/**
 * The outcomes when the `away` club of the first leg wins every tie: in the promotion play-offs the
 * higher placed one, in the play-out a drawn one. For the reports, which play no ties.
 */
export function spanishSeededOutcomes(input: SpanishInput): SpanishOutcomes {
	const first = spanishSemis(input);
	const winners = (ties: readonly SpanishTie[]) => ties.map((t) => t.away);
	const semis = winners(first.filter((t) => t.kind === "semi"));
	return {
		semis,
		finals: winners(spanishFinals(input, semis)),
		playout: winners(first.filter((t) => t.kind === "playout")),
	};
}

/** Promotions, relegations and leagues of the next season; deterministic for the same input. */
export function spanishTransition(
	input: SpanishInput,
	outcomes: SpanishOutcomes,
): SpanishTransition {
	const tiers = decideTables(input);
	const semis = semiTies(tiers, input.seed);
	const finals = finalTies(tiers, semis, outcomes.semis, input.seed);
	const wonFinal = checkWinners("final", finals, outcomes.finals);
	const wonPlayout = checkWinners(
		"play-out",
		tiers.flatMap((t) => playoutOf(t, input.seed)),
		outcomes.playout,
	);

	/** Tier next season; complete for a tier before the one below is worked out. */
	const next = new Map<number, number>();
	const moved: { entry: Entry; tier: Tier; kind: ClubMove["kind"] }[] = [];
	const blocked: BlockedReserve[] = [];

	for (const decision of tiers) {
		const { tier, all, playoff } = decision;
		const byId = new Map(all.map((e) => [e.clubId, e]));
		const playoffIds = new Set(playoff.map((e) => e.clubId));
		const mayGoUp = (e: Entry): boolean => {
			const senior = input.seniors.get(e.clubId);
			return senior === undefined || (next.get(senior) ?? tier) < tier - 1;
		};
		const relegated = [
			...decision.relegated,
			...decision.playout.filter((e) => !wonPlayout.has(e.clubId)),
		];
		const staysDown = new Set(relegated.map((e) => e.clubId));

		// The winner of a final goes up, else the loser; what is left goes to the losing
		// semi-finalists of the path (tier 4 has one path for all) and then to the other clubs.
		const up = new Map<number, ClubMove["kind"]>(
			decision.promoted.map((e) => [e.clubId, "promoted"]),
		);
		const tierBlocked = [...decision.blocked];
		const open: CareerLeagueId[] = [];
		const tierFinals = finals.filter((f) => byId.has(f.home));
		for (const { home, away, hostLeagueId } of tierFinals) {
			const [winner, loser] = (
				wonFinal.has(home) ? [home, away] : [away, home]
			).map((id) => byId.get(id) as Entry) as [Entry, Entry];
			if (mayGoUp(winner)) {
				up.set(winner.clubId, "playoff");
				continue;
			}
			tierBlocked.push({
				clubId: winner.clubId,
				leagueApiId: winner.leagueApiId,
				seniorClubId: input.seniors.get(winner.clubId) as number,
				lost: "playoffWin",
			});
			if (mayGoUp(loser)) up.set(loser.clubId, "playoff");
			else open.push(hostLeagueId);
		}
		const finalists = new Set(tierFinals.flatMap((f) => [f.home, f.away]));
		for (const host of open) {
			const path = new Set(
				semis
					.filter((s) => tier === 4 || s.hostLeagueId === host)
					.flatMap((s) => [s.home, s.away]),
			);
			const free = all
				.filter((e) => !up.has(e.clubId) && !staysDown.has(e.clubId))
				.filter(mayGoUp)
				.sort(byRecord);
			const club =
				free.find((e) => path.has(e.clubId) && !finalists.has(e.clubId)) ??
				free.find((e) => !playoffIds.has(e.clubId)) ??
				fail(`nobody may take the free promotion of league ${host}`);
			up.set(club.clubId, "playoff");
		}

		for (const entry of all) {
			const kind =
				up.get(entry.clubId) ??
				(staysDown.has(entry.clubId) ? "relegated" : undefined);
			next.set(
				entry.clubId,
				kind === undefined ? tier : kind === "relegated" ? tier + 1 : tier - 1,
			);
			if (kind) moved.push({ entry, tier, kind });
		}
		const order = new Map(all.map((e, i) => [e.clubId, i]));
		blocked.push(
			...tierBlocked
				.filter((b) => !up.has(b.clubId))
				.sort(
					(a, b) => (order.get(a.clubId) ?? 0) - (order.get(b.clubId) ?? 0),
				),
		);
	}

	const leagues = nextLeagues(input, next);
	const leagueOf = new Map(
		Object.entries(leagues).flatMap(([id, clubs]) =>
			clubs.map((clubId): [number, CareerLeagueId] => [
				clubId,
				Number(id) as CareerLeagueId,
			]),
		),
	);
	return {
		leagues,
		moves: moved.map(({ entry, kind }) => ({
			clubId: entry.clubId,
			from: entry.leagueApiId,
			to: leagueOf.get(entry.clubId) as CareerLeagueId,
			kind,
		})),
		blocked,
		dragged: tiers.flatMap((t) => t.dragged),
	};
}

/** Splits the clubs of every tier into its leagues; throws when a rule of the world is broken. */
function nextLeagues(
	input: SpanishInput,
	next: ReadonlyMap<number, number>,
): Record<number, number[]> {
	for (const [clubId, tier] of next) {
		const senior = input.seniors.get(clubId);
		if (senior === undefined || tier === LOWEST_TIER) continue;
		if ((next.get(senior) ?? tier) >= tier)
			fail(`reserve team ${clubId} is not below its senior team ${senior}`);
	}
	const leagues: Record<number, number[]> = {};
	for (const tier of TIERS) {
		const { size } = SPANISH_RULES[tier];
		const ids = leaguesOfTier(tier);
		const clubs = [...next]
			.filter(([, t]) => t === tier)
			.map(([clubId]) => clubId)
			.sort((a, b) => a - b);
		if (clubs.length !== size * ids.length) {
			fail(
				`tier ${tier} gets ${clubs.length} clubs instead of ${size * ids.length}`,
			);
		}
		const [only, ...others] = ids;
		if (only !== undefined && others.length === 0) {
			leagues[only] = clubs;
			continue;
		}
		const groupOf = assignGroups(
			clubs.map((clubId) => ({
				clubId,
				...(input.locations.get(clubId) ??
					fail(`club ${clubId} has no location`)),
			})),
			ids.map((leagueApiId) => ({
				leagueApiId,
				size,
				...(input.centres[leagueApiId] ??
					fail(`league ${leagueApiId} has no centre`)),
			})),
		);
		for (const id of ids)
			leagues[id] = clubs.filter((clubId) => groupOf.get(clubId) === id);
	}
	return leagues;
}
