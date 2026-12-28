// The cup screen (`/game/[id]/puchar`), one cup at a time: every revealed round with its results,
// the user's cup matches, the cup's top scorers of the season and the winners of past finals, plus
// the cups the screen can show. Pure assembly over the loaders' rows (cup.ts), no DB.

import { CAREER_COUNTRIES, type CareerCountry } from "~/engine/career-leagues";
import { CUP_RULES } from "~/engine/cups";
import {
	CALENDAR,
	type CupId,
	LEAGUE_CUP_ID,
	type WorldCalendar,
} from "~/engine/world-calendar";
import { type CupFinal, type CupMatchRow, cupFinalWinner } from "./cup";
import { drawKey } from "./inbox-model";
import { type CupMatchView, cupViewOf } from "./round-screen";
import {
	type ScorerRow,
	type StandingsFixture,
	type StandingsGoal,
	topScorers,
} from "./standings";

export type CupScreenInput = {
	/** The cup shown; rows of other cups are ignored. */
	cup: CupId;
	seasonNo: number;
	/** The user's club; null while he is unemployed (no own matches). */
	clubId: number | null;
	/**
	 * The game's reveal position (revealPosition, loadRevealPosition): a round is shown once its
	 * draw position (CALENDAR.cupDrawPosition) is at most this; later rounds stay hidden.
	 */
	revealPosition: number;
	/** Draws the user has not seen yet (loadPendingDraws, drawKey); missing = none. */
	pendingDraws?: ReadonlySet<string>;
	matches: CupMatchRow[];
	goals: StandingsGoal[];
	/** Finals of every season of the game, by season. */
	finals: CupFinal[];
};

export type CupScreenScorer = ScorerRow & { clubName: string };

export type CupWinner = {
	seasonNo: number;
	clubId: number;
	clubName: string;
	final: {
		home: string;
		away: string;
		homeGoals: number;
		awayGoals: number;
		extraTime: boolean;
		penalties: { home: number; away: number } | null;
	};
};

export type CupScreen = {
	/** The cup shown. */
	cup: CupId;
	seasonNo: number;
	/** The user's club (null while he is unemployed). */
	userClubId: number | null;
	/**
	 * Revealed rounds of the season, ascending, matches in draw order. `drawPending` = the user has not
	 * seen the draw yet: the matches are only for the draw window.
	 */
	rounds: { round: number; drawPending: boolean; matches: CupMatchView[] }[];
	/** The user's matches in the revealed rounds without those of a pending draw, by round. */
	ownMatches: (CupMatchView & { round: number })[];
	scorers: CupScreenScorer[];
	/** Winners of the played finals, newest season first. */
	winners: CupWinner[];
};

/** A cup the screen can show: available = it has rounds in the calendar. */
export type CupTab = { cup: CupId; available: boolean };

/** The cups of one country on the screen; `cup` = the one to open with the country. */
export type CupCountry = {
	country: CareerCountry;
	cup: CupId;
	cups: CupTab[];
};

/**
 * Every cup in screen order for a user of `country`: the cups of his country first, then those of the
 * others, each country's by the position of round 1 (League Cup, FA Cup).
 */
export function cupsInOrder(
	country: string,
	calendar: WorldCalendar = CALENDAR,
): CupId[] {
	const foreign = (cup: CupId) => (CUP_RULES[cup].country === country ? 0 : 1);
	const start = (cup: CupId) =>
		calendar.cupSlots(cup)[0] ?? Number.MAX_SAFE_INTEGER;
	return Object.values(CUP_RULES)
		.map((rules) => rules.id)
		.sort((a, b) => foreign(a) - foreign(b) || start(a) - start(b));
}

/**
 * The cups of a career with leagues in `countries` in the order of a user of `country`
 * (cupsInOrder), with their availability.
 */
export function cupTabs(
	country: string,
	countries: ReadonlySet<string>,
	calendar: WorldCalendar = CALENDAR,
): CupTab[] {
	return cupsInOrder(country, calendar)
		.filter((cup) => countries.has(CUP_RULES[cup].country))
		.map((cup) => ({ cup, available: calendar.cupRounds(cup) > 0 }));
}

/**
 * The cup to show a user of `country` without a choice, a cup of his country: the one of the nearest
 * cup position at or after `step`; after the last one the cup of the latest cup position; the League
 * Cup when the calendar has none of his country. `inSeason` = the cups with matches in the season
 * (missing = all): another one counts only before its round 1, as a career from before that cup, past
 * its round 1, gets it from the next season.
 */
export function nearestCup(
	step: number,
	country: string,
	calendar: WorldCalendar = CALENDAR,
	inSeason?: ReadonlySet<CupId>,
): CupId {
	const played = (cup: CupId) =>
		!inSeason ||
		inSeason.has(cup) ||
		(calendar.cupRounds(cup) > 0 && step < calendar.positionOfCupRound(cup, 1));
	const positions = cupsInOrder(country, calendar)
		.filter((cup) => CUP_RULES[cup].country === country && played(cup))
		.flatMap((cup) =>
			calendar.cupSlots(cup).map((_, i) => ({
				cup,
				position: calendar.positionOfCupRound(cup, i + 1),
			})),
		);
	positions.sort((a, b) => a.position - b.position);
	return (
		positions.find((p) => p.position >= step)?.cup ??
		positions.at(-1)?.cup ??
		LEAGUE_CUP_ID
	);
}

/**
 * The cup to open for `country`: its nearestCup among `cups` (the cups of that country), or the first
 * of them when the season has and can still get none (a career older than those cups).
 */
function openedCup(
	cups: readonly CupTab[],
	step: number,
	country: string,
	inSeason: ReadonlySet<CupId>,
	calendar: WorldCalendar,
): CupId {
	const nearest = nearestCup(step, country, calendar, inSeason);
	return cups.some((t) => t.cup === nearest)
		? nearest
		: (cups[0]?.cup ?? nearest);
}

/**
 * The cup of the screen: the `wanted` one when the career has it (`tabs`), else the one to open for
 * `country` (`inSeason` = the cups with matches in the season).
 */
export function chosenCup(
	wanted: CupId | undefined,
	tabs: readonly CupTab[],
	step: number,
	country: string,
	inSeason: ReadonlySet<CupId>,
): CupId {
	if (wanted !== undefined && tabs.some((t) => t.cup === wanted)) return wanted;
	const cups = tabs.filter((t) => CUP_RULES[t.cup].country === country);
	return openedCup(cups, step, country, inSeason, CALENDAR);
}

/**
 * The tabs by country for a user of `country`: his country first, then the others in the order of
 * CAREER_COUNTRIES; a country without a cup in `tabs` is left out. The cup to open is nearestCup of
 * the country, or its first cup when the season has and can still get none of them.
 */
export function cupCountries(
	tabs: readonly CupTab[],
	step: number,
	country: CareerCountry,
	inSeason: ReadonlySet<CupId>,
	calendar: WorldCalendar = CALENDAR,
): CupCountry[] {
	return [country, ...CAREER_COUNTRIES.filter((c) => c !== country)].flatMap(
		(c) => {
			const cups = tabs.filter((t) => CUP_RULES[t.cup].country === c);
			if (cups.length === 0) return [];
			const cup = openedCup(cups, step, c, inSeason, calendar);
			return [{ country: c, cup, cups }];
		},
	);
}

export function buildCupScreen(input: CupScreenInput): CupScreen {
	const { clubId, cup } = input;
	const isPending = (round: number) =>
		input.pendingDraws?.has(drawKey(cup, round)) ?? false;
	const ownCup = input.matches.filter((m) => m.cup === cup);
	const sorted = ownCup
		.filter(
			(m) => CALENDAR.cupDrawPosition(cup, m.round) <= input.revealPosition,
		)
		.sort((a, b) => a.round - b.round || a.fixtureId - b.fixtureId);
	const byRound = new Map<number, CupMatchView[]>();
	for (const m of sorted) {
		const list = byRound.get(m.round) ?? [];
		list.push(cupViewOf(m));
		byRound.set(m.round, list);
	}
	const ownMatches = sorted
		.filter(
			(m) =>
				clubId !== null &&
				(m.homeClubId === clubId || m.awayClubId === clubId) &&
				!isPending(m.round),
		)
		.map((m) => ({ ...cupViewOf(m), round: m.round }));

	const fixtureById = new Map<number, StandingsFixture>(
		sorted.map((m) => [
			m.fixtureId,
			{
				fixtureId: m.fixtureId,
				round: m.round,
				homeClubId: m.homeClubId,
				awayClubId: m.awayClubId,
			},
		]),
	);
	const names = new Map<number, string>();
	for (const m of ownCup) {
		names.set(m.homeClubId, m.homeName);
		names.set(m.awayClubId, m.awayName);
	}
	const scorers = topScorers(input.goals, fixtureById).map((s) => ({
		...s,
		clubName: names.get(s.clubId) ?? "",
	}));

	const winners: CupWinner[] = [];
	for (const f of input.finals) {
		if (f.cup !== cup) continue;
		const winnerId = cupFinalWinner(f);
		if (winnerId === null || !f.result) continue;
		const winner = [f.home, f.away].find((c) => c.clubId === winnerId);
		if (!winner) continue;
		const { result } = f;
		winners.push({
			seasonNo: f.seasonNo,
			clubId: winner.clubId,
			clubName: winner.name,
			final: {
				home: f.home.name,
				away: f.away.name,
				homeGoals: result.homeGoals,
				awayGoals: result.awayGoals,
				extraTime: result.extraTime,
				penalties:
					result.homePens !== null && result.awayPens !== null
						? { home: result.homePens, away: result.awayPens }
						: null,
			},
		});
	}
	winners.sort((a, b) => b.seasonNo - a.seasonNo);

	return {
		cup,
		seasonNo: input.seasonNo,
		userClubId: clubId,
		rounds: [...byRound].map(([round, matches]) => ({
			round,
			drawPending: isPending(round),
			matches,
		})),
		ownMatches,
		scorers,
		winners,
	};
}
