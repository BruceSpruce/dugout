// The coach windows of a career (S-17): the summer window inside startSeason (after promotion
// and relegation, before the new season's goals) and the winter window in the step write that
// leaves league step WINTER_WINDOW_AFTER_LEAGUE_STEP (after the coach points). The rules are the
// engine's (~/engine/coach-market.ts); planCoachWindow is the pure assembly of their inputs and
// of the new coaches, runCoachWindow the DB layer: it loads the inputs, applies the plan (spells,
// club of the coach, season rows, new coaches), logs every move in game_coach_move and re-ranks.
// The human coach (S-18) is sacked by the same rules on his own rng stream and gets offers
// (`humanOffers`): their vacancies are held out of the hiring chain until his decision
// (coach-offers.ts), which completes the window.
// The sackings are drawn per country, each on its own seed, so they do not depend on the other
// countries; the rest is one market of the market countries (marketOf; the leagues of the other
// countries only play, their coaches keep their clubs): the medians per tier, the human's offers and
// the hiring chain. A new coach comes mostly from the country of the club that hires him. The human
// belongs to the country of his club, while unemployed to that of his last club (coachCountries):
// it gives the seed of his draws and the country his offers start with.

import { sql } from "drizzle-orm";

import {
	CAREER_COUNTRIES,
	type CareerCountry,
	careerLeagueOf,
	isMarketCountry,
} from "~/engine/career-leagues";
import {
	COACH_MARKET,
	type CoachWindow,
	type Hire,
	type HumanOffer,
	hiringChain,
	humanOffers,
	longestLossRun,
	MAX_HUMAN_OFFERS,
	median,
	newCoachPoints,
	SACKING_MAX_TIER,
	type SackReason,
	sackings,
} from "~/engine/coach-market";
import { CUP_RULES } from "~/engine/cups";
import { cupWinner } from "~/engine/league-cup";
import { deriveSeed } from "~/engine/live-match";
import { createRng, hashString } from "~/engine/rng";
import {
	CALENDAR,
	type CupId,
	WINTER_WINDOW_AFTER_LEAGUE_STEP,
} from "~/engine/world-calendar";
import { generateCoach } from "~/import/synthetic/generate";
import {
	gameCoach,
	gameCoachMove,
	gameCoachOffer,
	gameCoachSpell,
} from "~/server/db/schema";
import type { DbOrTx } from "~/server/db/types";
import { lastSpellClubId, type SpellRow } from "./career-club";
import { rerankCoaches } from "./coach-ranking";
import { cupIdOf, loadCupCompetitionId, loadCupResults } from "./cup";
import { insertMessage } from "./inbox";
import { yearOf } from "./load-transition";
import { START_COUNTRY } from "./world";

/** Position of the last league step before the winter window. */
export const WINTER_WINDOW_LAST_POSITION = CALENDAR.positionOfLeagueStep(
	WINTER_WINDOW_AFTER_LEAGUE_STEP,
);

/** Seed of a country's draws in a window: England keeps the window's own seed. */
const countrySeed = (seed: number, country: CareerCountry): number =>
	country === "England" ? seed : hashString(`${country}|${seed}`);

/** Seed of a window's sacking draws: one stream per game, season, window and country. */
export const coachWindowSeed = (
	gameId: number,
	seasonNo: number,
	window: CoachWindow,
	country: CareerCountry,
): number =>
	countrySeed(
		deriveSeed(
			hashString("coach-market"),
			gameId,
			seasonNo,
			window === "summer" ? 1 : 2,
		),
		country,
	);

/** Key of the human's sacking draws, apart from the AI stream of the window. */
const HUMAN_STREAM_KEY = 0x4855;

/** Seed of the human's sacking draws in a window (adding him does not shift the AI draws). */
export const humanWindowSeed = (
	gameId: number,
	seasonNo: number,
	window: CoachWindow,
	country: CareerCountry,
): number =>
	deriveSeed(
		coachWindowSeed(gameId, seasonNo, window, country),
		HUMAN_STREAM_KEY,
	);

/** Tier and country of the league a club plays in. */
export type LeagueClub = { tier: number; country: CareerCountry };

/** The league clubs of one season of a game, by club id. */
export type LeagueClubs = ReadonlyMap<number, LeagueClub>;

/**
 * The market of a season: the clubs of the market countries and their coaches, with the unemployed.
 * Every window reads its clubs and coaches through it, so the background leagues change neither the
 * medians, the floors nor the draws. A coach at a club in no league stays: the windows refuse him.
 */
export function marketOf<T extends { clubId: number | null }>(
	clubs: LeagueClubs,
	coaches: readonly T[],
): { clubs: LeagueClubs; coaches: T[] } {
	const inMarket = (club: LeagueClub) => isMarketCountry(club.country);
	return {
		clubs: new Map([...clubs].filter(([, club]) => inMarket(club))),
		coaches: coaches.filter(({ clubId }) => {
			const club = clubId === null ? undefined : clubs.get(clubId);
			return club === undefined || inMarket(club);
		}),
	};
}

/** Country of a club by the leagues of a season; throws for a club in no league. */
export const countryOfClubIn =
	(clubs: LeagueClubs) =>
	(clubId: number): CareerCountry => {
		const club = clubs.get(clubId);
		if (club === undefined) {
			throw new Error(
				`coach-market: club ${clubId} is in no league of the season`,
			);
		}
		return club.country;
	};

/**
 * Country of every coach on the market: that of his club's league, for an unemployed one that of his
 * last club (`lastClubs`: coach -> club), START_COUNTRY without any. Throws for a club in no league.
 */
export function coachCountries(
	coaches: readonly { coachId: number; clubId: number | null }[],
	lastClubs: ReadonlyMap<number, number>,
	clubs: LeagueClubs,
): Map<number, CareerCountry> {
	return new Map(
		coaches.map(({ coachId, clubId }) => {
			if (clubId !== null) return [coachId, countryOfClubIn(clubs)(clubId)];
			const last = clubs.get(lastClubs.get(coachId) ?? -1);
			return [coachId, last?.country ?? START_COUNTRY];
		}),
	);
}

/** A coach who holds a club when the window opens. */
export type WindowSeat = {
	coachId: number;
	clubId: number;
	isHuman: boolean;
	points: number;
	/** Tier of the club in the season the window belongs to (summer: the new season). */
	tier: number;
	/** Summer: the club's tier in the season just finished (null in winter). */
	previousTier: number | null;
	/** Summer: relegated at the end of the finished season. */
	relegated: boolean;
};

/** A ledger row since the last window (league and cup matches only). */
export type WindowLedgerRow = {
	coachId: number;
	clubId: number;
	/** CALENDAR position of the match. */
	step: number;
	/** 1 / 0.5 / 0; after a shootout 0.75 / 0.25. */
	score: number;
	stage: "league" | "cup";
	opponentClubId: number;
};

export type NewCoach = {
	/** `game:<g>:coach:<n>`: the generator's key, so a replay gives the same coach. */
	clubKey: string;
	name: string;
	nationality: string | null;
	birthDate: string | null;
	formation: string;
	points: number;
};

export type WindowHire = {
	clubId: number;
	coach: { coachId: number } | { new: NewCoach };
	source: "unemployed" | "poached" | "new";
	/** Poached: the club he leaves. */
	fromClubId: number | null;
};

export type WindowPlan = {
	sacked: { coachId: number; clubId: number; reason: SackReason }[];
	hires: WindowHire[];
	/** The human's offers; their vacancies are not in `hires` (held until his decision). */
	offers: HumanOffer[];
	/** Loss run and cup upset of every seat (by coach id). */
	inputs: Map<number, { lossRun: number; cupUpset: boolean }>;
};

/** A ledger row as the window loads it, with the cup and round of a cup match. */
export type WindowMatchRow = WindowLedgerRow & {
	fixtureId: number;
	/** The cup of a cup match; null in the league. */
	cup: CupId | null;
	round: number;
};

/**
 * The ledger rows of a window with a two-legged cup tie as one row: the first leg is left out and
 * the second one scores 1 or 0 by the winner of the tie (`tieWinners`: club id per fixture of a second
 * leg). The rows of a super cup are left out: a defeat there is no cup upset. Every other row is
 * unchanged. Throws for a second leg without a winner.
 */
export function windowLedgerOf(
	rows: readonly WindowMatchRow[],
	tieWinners: ReadonlyMap<number, number>,
): WindowLedgerRow[] {
	return rows.flatMap(({ fixtureId, cup, round, ...row }) => {
		if (cup !== null && CUP_RULES[cup].superCup) return [];
		const leg = cup === null ? null : CUP_RULES[cup].legOf(round);
		if (leg === null) return [row];
		if (leg === 1) return [];
		const winner = tieWinners.get(fixtureId);
		if (winner === undefined) {
			throw new Error(`coach-market: no tie winner for fixture ${fixtureId}`);
		}
		return [{ ...row, score: winner === row.clubId ? 1 : 0 }];
	});
}

/** The winner of every tie whose second leg is in `rows`, by the fixture of that leg. */
async function loadTieWinners(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	rows: readonly { cup: CupId | null; round: number }[],
): Promise<Map<number, number>> {
	const winners = new Map<number, number>();
	const legs = new Map(
		rows.flatMap(({ cup, round }) =>
			cup !== null && CUP_RULES[cup].legOf(round) === 2
				? [[`${cup}:${round}`, { cup, round }] as const]
				: [],
		),
	);
	for (const { cup, round } of legs.values()) {
		const id = await loadCupCompetitionId(tx, gameId, seasonNo, cup);
		if (id === null) continue;
		for (const r of await loadCupResults(
			tx,
			gameId,
			seasonNo,
			cup,
			id,
			round,
		)) {
			winners.set(r.fixtureId, cupWinner(r));
		}
	}
	return winners;
}

/**
 * Loss run and cup upset of every seat from the ledger rows since the last window: only the rows
 * of the seat's coach at the seat's club count; the run is the longest of consecutive league losses
 * (score 0) in position order; an upset is a cup tie lost (score < 0.5) against a club of a lower
 * tier (a higher tier number in `ledgerTiers`, the tiers of the ledger's season).
 */
export function windowInputs(
	seats: readonly WindowSeat[],
	ledger: readonly WindowLedgerRow[],
	ledgerTiers: ReadonlyMap<number, number>,
): Map<number, { lossRun: number; cupUpset: boolean }> {
	const out = new Map<number, { lossRun: number; cupUpset: boolean }>();
	for (const s of seats) {
		const own = ledger
			.filter((r) => r.coachId === s.coachId && r.clubId === s.clubId)
			.sort((a, b) => a.step - b.step);
		const lossRun = longestLossRun(
			own.filter((r) => r.stage === "league").map((r) => r.score === 0),
		);
		const ownTier = ledgerTiers.get(s.clubId);
		const cupUpset = own.some(
			(r) =>
				r.stage === "cup" &&
				r.score < 0.5 &&
				ownTier !== undefined &&
				(ledgerTiers.get(r.opponentClubId) ?? 0) > ownTier,
		);
		out.set(s.coachId, { lossRun, cupUpset });
	}
	return out;
}

/**
 * The engine's hires as window hires: a new coach is generated as `game:<gameId>:coach:<coachCount
 * + k>` for the k-th new coach in chain order (`coachCount` = coaches of the game before), so a
 * replay gives the same coaches. A new coach comes mostly from the country of the club that hires him.
 */
export function windowHiresOf(
	hires: readonly Hire[],
	input: {
		gameId: number;
		coachCount: number;
		year: number;
		countryOfClub: (clubId: number) => CareerCountry;
	},
): WindowHire[] {
	let created = 0;
	return hires.map((h): WindowHire => {
		if (typeof h.coachId === "number") {
			return {
				clubId: h.clubId,
				coach: { coachId: h.coachId },
				source: typeof h.from === "object" ? "poached" : "unemployed",
				fromClubId: typeof h.from === "object" ? h.from.clubId : null,
			};
		}
		created++;
		const clubKey = `game:${input.gameId}:coach:${input.coachCount + created}`;
		const g = generateCoach({
			clubKey,
			country: input.countryOfClub(h.clubId),
			season: input.year,
		});
		return {
			clubId: h.clubId,
			coach: {
				new: {
					clubKey,
					name: g.name,
					nationality: g.nationality,
					birthDate: g.birthDate,
					formation: g.formation,
					points: h.coachId.points,
				},
			},
			source: "new",
			fromClubId: null,
		};
	});
}

/** Median points per tier of `seats` (the coaches who stay: the base of poaching and offers). */
export function tierMediansOf(
	seats: readonly { tier: number; points: number }[],
): Record<number, number> {
	const out: Record<number, number> = {};
	for (const tier of new Set(seats.map((s) => s.tier))) {
		out[tier] = median(
			seats.filter((s) => s.tier === tier).map((s) => s.points),
		);
	}
	return out;
}

/**
 * Test hooks of a step write, for career:smoke only (the routers never pass them).
 * `forceSackHuman`: a coach window run by the write sacks the human (reason `random`) whatever
 * his draws, so the smoke can walk the unemployed path deterministically.
 * `forceOfferFrom`: an employed human keeps his club in the window and gets a `vacancy` offer from
 * this country whatever his points (one of the 3 places is his for it). A vacancy there of his tier
 * or a higher one is used; without one an AI coach of his tier there is sacked (reason `random`).
 * It wins over `forceSackHuman`; an unemployed human is left alone.
 */
export type WindowHooks = {
	forceSackHuman?: boolean;
	forceOfferFrom?: CareerCountry;
};

/**
 * The plan of one window of the whole world.
 * - Sackings (engine rules) per country in the order of CAREER_COUNTRIES, each on its own
 *   coachWindowSeed; the human seat on the humanWindowSeed of his country.
 * - One market of all countries: median points per tier among the coaches who stay, the human's
 *   offers and the hiring chain (vacancies of the sacked coaches except the ones offered to the
 *   human; candidates: the unemployed AI coaches, AI coaches of lower-tier clubs above the share of
 *   the tier's median). A new coach is generated as `game:<gameId>:coach:<coachCount + k>` for the
 *   k-th new coach of the chain.
 * Offers: employed and not sacked in this window (status employed), or unemployed when the window
 * opens (the human in `unemployed`); vacancies = the window's vacancies; a `replace` offer (only
 * for an unemployed human without a vacancy offer from his country) picks among the AI coaches who
 * keep their club through the chain.
 */
export function planCoachWindow(
	input: {
		gameId: number;
		seasonNo: number;
		window: CoachWindow;
		/** Season year of the generator (yearOf(seasonNo)). */
		year: number;
		seats: readonly WindowSeat[];
		ledger: readonly WindowLedgerRow[];
		ledgerTiers: ReadonlyMap<number, number>;
		/** Coaches without a club; `isHuman` marks the human (never hired by the chain). */
		unemployed: readonly {
			coachId: number;
			points: number;
			isHuman?: boolean;
		}[];
		/** Country of every coach given (coachCountries). */
		countryOf: ReadonlyMap<number, CareerCountry>;
		/** Country of every club of the seats. */
		countryOfClub: (clubId: number) => CareerCountry;
		/** Coaches of the game before the window (numbers the new ones). */
		coachCount: number;
	} & WindowHooks,
): WindowPlan {
	const { countryOfClub } = input;
	const inputs = windowInputs(input.seats, input.ledger, input.ledgerTiers);
	const humanSeat = input.seats.find((s) => s.isHuman);
	const forcedCountry = humanSeat ? input.forceOfferFrom : undefined;
	const sacked = CAREER_COUNTRIES.flatMap((country) => {
		const seats = input.seats.filter(
			(s) => countryOfClub(s.clubId) === country,
		);
		const seed = [input.gameId, input.seasonNo, input.window, country] as const;
		const out = sackings({
			window: input.window,
			seats: seats.map((s) => {
				const x = inputs.get(s.coachId);
				return {
					coachId: s.coachId,
					clubId: s.clubId,
					tier: s.tier,
					...(s.previousTier === null ? {} : { previousTier: s.previousTier }),
					isHuman: s.isHuman,
					lossRunSinceLastWindow: x?.lossRun ?? 0,
					cupUpsetSinceLastWindow: x?.cupUpset ?? false,
					relegated: s.relegated,
				};
			}),
			rng: createRng(coachWindowSeed(...seed)),
			// Without his rng the human is not evaluated.
			...(forcedCountry === undefined
				? { humanRng: createRng(humanWindowSeed(...seed)) }
				: {}),
		});
		const isSacked = (s: WindowSeat) =>
			out.some((x) => x.coachId === s.coachId);
		let forced: WindowSeat | undefined;
		if (forcedCountry === undefined) {
			if (input.forceSackHuman) {
				forced = seats.find((s) => s.isHuman && !isSacked(s));
			}
		} else if (humanSeat && forcedCountry === country) {
			if (!seats.some((s) => s.tier <= humanSeat.tier && isSacked(s))) {
				forced = seats
					.filter((s) => !s.isHuman && s.tier === humanSeat.tier)
					.sort((a, b) => a.clubId - b.clubId)[0];
			}
		}
		if (forced) out.push({ coachId: forced.coachId, reason: "random" });
		return out;
	});
	const seatOf = new Map(input.seats.map((s) => [s.coachId, s]));
	const sackedIds = new Set(sacked.map((x) => x.coachId));
	const stay = input.seats.filter((s) => !sackedIds.has(s.coachId));
	const tierMedians = tierMediansOf(stay);
	const vacancies = sacked.map((x) => {
		const s = seatOf.get(x.coachId) as WindowSeat;
		return {
			clubId: s.clubId,
			tier: s.tier,
			country: countryOfClub(s.clubId),
		};
	});
	const humanIdle = input.unemployed.find((u) => u.isHuman);
	const human = humanSeat ?? humanIdle;
	const homeCountry = human ? input.countryOf.get(human.coachId) : undefined;
	const offerFor = (
		replaceable: Parameters<typeof humanOffers>[0]["replaceable"],
	): HumanOffer[] =>
		human === undefined || sackedIds.has(human.coachId)
			? []
			: humanOffers({
					status: humanSeat ? "employed" : "unemployed",
					humanTier: humanSeat?.tier ?? null,
					points: human.points,
					vacancies,
					tierMedians,
					replaceable,
					homeCountry,
				});
	let offers = offerFor([]);
	if (
		humanSeat &&
		forcedCountry !== undefined &&
		!offers.some((o) => countryOfClub(o.clubId) === forcedCountry)
	) {
		const [place] = vacancies
			.filter((v) => v.country === forcedCountry && v.tier <= humanSeat.tier)
			.sort((a, b) => a.tier - b.tier || a.clubId - b.clubId);
		if (place) {
			offers = [
				...offers.slice(0, MAX_HUMAN_OFFERS - 1),
				{
					clubId: place.clubId,
					tier: place.tier,
					kind: "vacancy",
					replacedCoachId: null,
				},
			];
		}
	}
	const held = new Set(offers.map((o) => o.clubId));
	const chain = hiringChain({
		vacancies: vacancies.filter((v) => !held.has(v.clubId)),
		unemployed: input.unemployed
			.filter((u) => !u.isHuman)
			.map((u) => ({ coachId: u.coachId, points: u.points })),
		employed: stay.map((s) => ({
			coachId: s.coachId,
			clubId: s.clubId,
			tier: s.tier,
			points: s.points,
			isHuman: s.isHuman,
		})),
		tierMedians,
		newCoachPoints,
		moved: sackedIds,
	});
	if (!humanSeat && humanIdle) {
		// The same vacancies again, now with a replace offer if he needs one: among the AI coaches the
		// chain left in place.
		const chainMoved = new Set(
			chain.flatMap((h) => (typeof h.coachId === "number" ? [h.coachId] : [])),
		);
		offers = offerFor(
			stay
				.filter((s) => !chainMoved.has(s.coachId))
				.map((s) => ({
					coachId: s.coachId,
					clubId: s.clubId,
					tier: s.tier,
					points: s.points,
					country: countryOfClub(s.clubId),
				})),
		);
	}
	return {
		sacked: sacked.map((x) => ({
			coachId: x.coachId,
			clubId: (seatOf.get(x.coachId) as WindowSeat).clubId,
			reason: x.reason,
		})),
		hires: windowHiresOf(chain, input),
		offers,
		inputs,
	};
}

/** The league clubs of one season of a game with their tier and country. */
export async function loadLeagueClubs(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
): Promise<Map<number, LeagueClub>> {
	const rows = await tx.execute<{
		club_id: number;
		tier: number;
		league_api_id: number;
	}>(
		sql`select distinct f.home_club_id as club_id, gc.tier, cs.league_api_id
			from dugout_game_competition gc
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			join dugout_fixture f on f.competition_season_id = gc.competition_season_id
			where gc.game_id = ${gameId} and gc.season_no = ${seasonNo} and gc.stage = 'league'`,
	);
	return new Map(
		rows.map((r) => [
			r.club_id,
			{ tier: r.tier, country: careerLeagueOf(r.league_api_id).country },
		]),
	);
}

/** The last club of every unemployed coach of a game (lastSpellClubId); none without a spell. */
async function loadLastClubs(
	tx: DbOrTx,
	gameId: number,
): Promise<Map<number, number>> {
	const rows = await tx.execute<{
		coach_id: number;
		club_id: number;
		from_season: number;
		from_position: number;
		to_season: number | null;
		to_position: number | null;
	}>(
		sql`select s.coach_id, s.club_id, s.from_season, s.from_position, s.to_season, s.to_position
			from dugout_game_coach_spell s
			join dugout_game_coach h on h.id = s.coach_id and h.club_id is null
			where s.game_id = ${gameId}`,
	);
	const spells = new Map<number, SpellRow[]>();
	for (const r of rows) {
		const spell = {
			clubId: r.club_id,
			fromSeason: r.from_season,
			fromPosition: r.from_position,
			toSeason: r.to_season,
			toPosition: r.to_position,
		};
		spells.set(r.coach_id, [...(spells.get(r.coach_id) ?? []), spell]);
	}
	return new Map(
		[...spells].flatMap(([coachId, own]): [number, number][] => {
			const clubId = lastSpellClubId(own);
			return clubId === null ? [] : [[coachId, clubId]];
		}),
	);
}

export type WindowResult = {
	window: CoachWindow;
	/** Seats of tiers 1-4 at risk (the human included): loss run >= COACH_MARKET.lossRun, cup upset, relegated. */
	atRisk: { losses: number; cupUpset: number; relegated: number };
	sacked: WindowPlan["sacked"];
	hires: WindowHire[];
	/** The human's offers written by the window (pending until his decision). */
	offers: HumanOffer[];
};

/** Where a window (or the decision that completes it) writes: its season, window and position. */
export type WindowWrite = {
	tx: DbOrTx;
	gameId: number;
	seasonNo: number;
	window: CoachWindow;
	/** CALENDAR position from which the moves hold. */
	position: number;
};

/** Closes the coach's open spell at the window's position. */
export const closeSpell = (
	w: WindowWrite,
	coachId: number,
	reason: "sacked" | "poached",
) =>
	w.tx.execute(
		sql`update dugout_game_coach_spell
			set to_season = ${w.seasonNo}, to_position = ${w.position}, end_reason = ${reason}
			where game_id = ${w.gameId} and coach_id = ${coachId} and to_season is null`,
	);

/**
 * Winter: the leaving coach's season row of the club gets left_position (never evaluated). Summer:
 * nothing (the window runs before the season's goals; the decision hands the row on).
 */
export const leaveSeasonRow = (
	w: WindowWrite,
	coachId: number,
	clubId: number,
) =>
	w.window === "winter"
		? w.tx.execute(
				sql`update dugout_game_coach_season set left_position = ${w.position}
					where game_id = ${w.gameId} and season_no = ${w.seasonNo} and coach_id = ${coachId}
						and club_id = ${clubId} and left_position is null`,
			)
		: Promise.resolve();

/** Winter: the club's goal of the season goes on with the incoming coach (copy of the row left at the position). */
export const copyClubSeasonRow = (
	w: WindowWrite,
	coachId: number,
	clubId: number,
) =>
	w.tx.execute(
		sql`insert into dugout_game_coach_season
				(game_id, season_no, coach_id, club_id, league_api_id, expected_place, goal,
					extra_goal)
			select game_id, season_no, ${coachId}::int, club_id, league_api_id, expected_place,
				goal, extra_goal
			from dugout_game_coach_season
			where game_id = ${w.gameId} and season_no = ${w.seasonNo} and club_id = ${clubId}
				and left_position = ${w.position}
			order by coach_id
			limit 1
			on conflict do nothing`,
	);

/** A move row of the window without its key columns (seq is given by the log). */
export type MoveEntry = Omit<
	typeof gameCoachMove.$inferInsert,
	"gameId" | "seasonNo" | "window" | "seq" | "position"
>;

/**
 * Applies hires in chain order (every target club is vacant already: sacked, or left by a poached
 * coach): new coaches are inserted, poached coaches leave their club (spell closed, season row
 * left), the hired take the club (never the human: guarded) and open a spell; `seasonRow` gives the
 * incoming coach his season row of the club (default: the winter copy, nothing in summer). Every
 * hire is logged.
 */
export async function applyHires(
	w: WindowWrite,
	hires: readonly WindowHire[],
	log: (m: MoveEntry) => void,
	seasonRow?: (coachId: number, clubId: number) => Promise<unknown>,
): Promise<void> {
	const { tx, gameId } = w;
	for (const h of hires) {
		let coachId: number;
		if ("new" in h.coach) {
			const n = h.coach.new;
			const [row] = await tx
				.insert(gameCoach)
				.values({
					gameId,
					clubId: h.clubId,
					isHuman: false,
					name: n.name,
					nationality: n.nationality,
					birthDate: n.birthDate,
					formation: n.formation,
					seedPoints: n.points,
					points: n.points,
				})
				.returning({ id: gameCoach.id });
			if (!row) throw new Error("coach-market: new coach not inserted");
			coachId = row.id;
		} else {
			coachId = h.coach.coachId;
			if (h.fromClubId !== null) {
				await closeSpell(w, coachId, "poached");
				await leaveSeasonRow(w, coachId, h.fromClubId);
			}
			const moved = await tx.execute(
				sql`update dugout_game_coach set club_id = ${h.clubId}
					where game_id = ${gameId} and id = ${coachId} and not is_human
					returning id`,
			);
			if (moved.length !== 1) {
				throw new Error(`coach-market: coach ${coachId} not moved`);
			}
		}
		await tx.insert(gameCoachSpell).values({
			gameId,
			coachId,
			clubId: h.clubId,
			fromSeason: w.seasonNo,
			fromPosition: w.position,
		});
		if (seasonRow) await seasonRow(coachId, h.clubId);
		else if (w.window === "winter")
			await copyClubSeasonRow(w, coachId, h.clubId);
		log({
			coachId,
			clubId: h.clubId,
			kind: "hired",
			source: h.source,
			fromClubId: h.fromClubId,
		});
	}
}

/**
 * Runs one coach window of season `seasonNo` inside the caller's transaction.
 * - winter: in the step write leaving WINTER_WINDOW_LAST_POSITION, after the coach points;
 *   `position` = the write's next position (the first one of the new coaches); inputs from the
 *   ledger of the season up to WINTER_WINDOW_LAST_POSITION.
 * - summer: in startSeason of `seasonNo`, after its competitions exist and before its goals;
 *   `position` = the start of the season; inputs from the ledger of the season before after WINTER_WINDOW_LAST_POSITION,
 *   `relegated` = the clubs relegated by the transition (eligibility by the old tier).
 * Applies the plan of the world (planCoachWindow): first every sacking, then the hires in chain order
 * (a poached coach leaves a club of either country before the chain fills it). Closes the spells of
 * sacked and poached coaches (the human included), the sacked lose their club, new coaches are
 * inserted (seed points = newCoachPoints of the tier), the hired take the club and open a spell; in
 * winter the leaving coach's season row gets left_position and the incoming coach a row of the club
 * with its goal. Logs every move, then re-ranks every coach once (rank changes of the step kept). The
 * human's offers are written pending (with a `coachOffers` message) whether or not anybody was sacked;
 * their vacancies stay without a coach. The caller's position guard makes a repeat throw `roundMoved`
 * and roll back.
 */
export async function runCoachWindow(
	tx: DbOrTx,
	gameId: number,
	seasonNo: number,
	window: CoachWindow,
	opts: {
		position: number;
		relegated?: ReadonlySet<number>;
	} & WindowHooks,
): Promise<WindowResult> {
	const { position } = opts;
	const ledgerSeason = window === "winter" ? seasonNo : seasonNo - 1;
	const leagueClubs = await loadLeagueClubs(tx, gameId, seasonNo);
	const ledgerClubs =
		window === "winter"
			? leagueClubs
			: await loadLeagueClubs(tx, gameId, ledgerSeason);
	const ledgerTiers = new Map(
		[...ledgerClubs].map(([clubId, c]) => [clubId, c.tier]),
	);
	const rows = await tx.execute<{
		coach_id: number;
		club_id: number | null;
		is_human: boolean;
		points: number;
	}>(
		sql`select id as coach_id, club_id, is_human, points from dugout_game_coach
			where game_id = ${gameId}`,
	);
	const { clubs, coaches } = marketOf(
		leagueClubs,
		rows.map((c) => ({
			coachId: c.coach_id,
			clubId: c.club_id,
			isHuman: c.is_human,
			points: Number(c.points),
		})),
	);
	const seats: WindowSeat[] = [];
	const unemployed: { coachId: number; points: number; isHuman: boolean }[] =
		[];
	for (const c of coaches) {
		if (c.clubId === null) {
			unemployed.push({
				coachId: c.coachId,
				points: c.points,
				isHuman: c.isHuman,
			});
			continue;
		}
		const tier = clubs.get(c.clubId)?.tier;
		if (tier === undefined) {
			throw new Error(
				`coach-market: club ${c.clubId} is in no league of season ${seasonNo}`,
			);
		}
		seats.push({
			coachId: c.coachId,
			clubId: c.clubId,
			isHuman: c.isHuman,
			points: c.points,
			tier,
			previousTier:
				window === "summer" ? (ledgerTiers.get(c.clubId) ?? null) : null,
			relegated:
				window === "summer" && (opts.relegated?.has(c.clubId) ?? false),
		});
	}
	const range =
		window === "winter"
			? sql`m.step <= ${WINTER_WINDOW_LAST_POSITION}`
			: sql`m.step > ${WINTER_WINDOW_LAST_POSITION}`;
	// The current coach's rows at his current club (a coach who moved has none of the old club).
	const ledger = await tx.execute<{
		coach_id: number;
		club_id: number;
		step: number;
		score: number;
		stage: "league" | "cup";
		opponent_club_id: number;
		fixture_id: number;
		cup: number | null;
		round: number;
	}>(
		sql`select m.coach_id, m.club_id, m.step, m.score, gc.stage, f.id as fixture_id, f.round,
				case when gc.stage = 'cup' then cs.league_api_id end as cup,
				case when f.home_club_id = m.club_id then f.away_club_id else f.home_club_id end
					as opponent_club_id
			from dugout_game_coach_match m
			join dugout_game_coach h on h.id = m.coach_id and h.club_id = m.club_id
			join dugout_fixture f on f.id = m.fixture_id
			join dugout_game_competition gc on gc.game_id = m.game_id
				and gc.season_no = m.season_no and gc.competition_season_id = f.competition_season_id
			join dugout_competition_season cs on cs.id = gc.competition_season_id
			where m.game_id = ${gameId} and m.season_no = ${ledgerSeason}
				and gc.stage in ('league', 'cup') and ${range}`,
	);
	const matches = ledger.map(
		(r): WindowMatchRow => ({
			coachId: r.coach_id,
			clubId: r.club_id,
			step: r.step,
			score: Number(r.score),
			stage: r.stage,
			opponentClubId: r.opponent_club_id,
			fixtureId: r.fixture_id,
			cup: r.cup === null ? null : cupIdOf(r.cup),
			round: r.round,
		}),
	);
	const { inputs, sacked, hires, offers } = planCoachWindow({
		countryOf: coachCountries(coaches, await loadLastClubs(tx, gameId), clubs),
		countryOfClub: countryOfClubIn(clubs),
		gameId,
		seasonNo,
		window,
		year: yearOf(seasonNo),
		seats,
		ledger: windowLedgerOf(
			matches,
			await loadTieWinners(tx, gameId, ledgerSeason, matches),
		),
		ledgerTiers,
		unemployed,
		// Of the whole world: it numbers the new coaches of the game.
		coachCount: rows.length,
		forceSackHuman: opts.forceSackHuman,
		forceOfferFrom: opts.forceOfferFrom,
	});
	const atRisk = { losses: 0, cupUpset: 0, relegated: 0 };
	for (const s of seats) {
		if (Math.min(s.tier, s.previousTier ?? s.tier) > SACKING_MAX_TIER) continue;
		const x = inputs.get(s.coachId);
		if ((x?.lossRun ?? 0) >= COACH_MARKET.lossRun) atRisk.losses++;
		if (x?.cupUpset) atRisk.cupUpset++;
		if (s.relegated) atRisk.relegated++;
	}
	const w: WindowWrite = { tx, gameId, seasonNo, window, position };
	if (sacked.length > 0) {
		const moves: (typeof gameCoachMove.$inferInsert)[] = [];
		const log = (m: MoveEntry) =>
			moves.push({
				gameId,
				seasonNo,
				window,
				seq: moves.length + 1,
				position,
				...m,
			});
		for (const x of sacked) {
			await closeSpell(w, x.coachId, "sacked");
			await leaveSeasonRow(w, x.coachId, x.clubId);
			await tx.execute(
				sql`update dugout_game_coach set club_id = null
					where game_id = ${gameId} and id = ${x.coachId}`,
			);
			log({
				coachId: x.coachId,
				clubId: x.clubId,
				kind: "sacked",
				reason: x.reason,
			});
		}
		await applyHires(w, hires, log);
		await tx.insert(gameCoachMove).values(moves);
		await rerankCoaches(tx, gameId, seasonNo, { keepPrevRank: true });
	}
	if (offers.length > 0) {
		await tx.insert(gameCoachOffer).values(
			offers.map((o) => ({
				gameId,
				seasonNo,
				window,
				clubId: o.clubId,
				tier: o.tier,
				kind: o.kind,
				replacedCoachId: o.replacedCoachId,
				createdPosition: position,
			})),
		);
		await insertMessage(tx, gameId, {
			kind: "coachOffers",
			seasonNo,
			position,
			params: { window, count: offers.length },
		});
	}
	return {
		window,
		atRisk,
		sacked,
		hires,
		offers,
	};
}
