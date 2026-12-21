// The League Cup screen (`/game/[id]/puchar`): every revealed round with its results, the user's
// cup matches, the cup's top scorers of the season and the winners of past finals. Pure assembly
// over the loaders' rows (cup.ts), no DB.

import { CALENDAR, LEAGUE_CUP_ID } from "~/engine/world-calendar";
import { type CupFinal, type CupMatchRow, cupFinalWinner } from "./cup";
import { type CupMatchView, cupViewOf } from "./round-screen";
import {
	type ScorerRow,
	type StandingsFixture,
	type StandingsGoal,
	topScorers,
} from "./standings";

export type CupScreenInput = {
	seasonNo: number;
	/** The user's club; null while he is unemployed (no own matches). */
	clubId: number | null;
	/** The world position the game is at; rounds of later positions stay hidden. */
	currentStep: number;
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
	seasonNo: number;
	/** The user's club (null while he is unemployed). */
	userClubId: number | null;
	/** Revealed rounds of the season, ascending, matches in draw order. */
	rounds: { round: number; matches: CupMatchView[] }[];
	/** The user's matches in the revealed rounds, by round. */
	ownMatches: (CupMatchView & { round: number })[];
	scorers: CupScreenScorer[];
	/** Winners of the played finals, newest season first. */
	winners: CupWinner[];
};

export function buildCupScreen(input: CupScreenInput): CupScreen {
	const { clubId } = input;
	const sorted = [...input.matches]
		.filter(
			(m) =>
				CALENDAR.positionOfCupRound(LEAGUE_CUP_ID, m.round) <=
				input.currentStep,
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
				clubId !== null && (m.homeClubId === clubId || m.awayClubId === clubId),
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
	for (const m of input.matches) {
		names.set(m.homeClubId, m.homeName);
		names.set(m.awayClubId, m.awayName);
	}
	const scorers = topScorers(input.goals, fixtureById).map((s) => ({
		...s,
		clubName: names.get(s.clubId) ?? "",
	}));

	const winners: CupWinner[] = [];
	for (const f of input.finals) {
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
		seasonNo: input.seasonNo,
		userClubId: clubId,
		rounds: [...byRound].map(([round, matches]) => ({ round, matches })),
		ownMatches,
		scorers,
		winners,
	};
}
