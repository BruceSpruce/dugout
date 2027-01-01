// Test data only: a finished season of a whole career world in memory (England and Spain, or the
// countries asked for; a background league has its table and nothing more) and its play-offs, played
// by a given rule.

import { CAREER_LEAGUES, careerLeagueOf } from "~/engine/career-leagues";
import {
	CAREER_LEAGUE_SIZES,
	type CareerLeagueId,
} from "~/engine/season-transition";
import { SPANISH_RULES } from "~/engine/spanish-transition";
import { SPANISH_GROUPS } from "~/import/world/spain";
import { SPANISH_CLUBS, seniorClubKeyOf } from "~/import/world/spain-clubs";
import type {
	GameCompetitionPlan,
	SeasonOutcome,
} from "~/server/game/load-transition";
import {
	finalMatchOf,
	type PlayoffMatch,
	semiFinalMatches,
} from "~/server/game/transition";

const KICKOFF = Date.UTC(2025, 4, 1);

const topKeys = Object.keys(SPANISH_CLUBS).filter((k) => k.startsWith("of:"));

/** Source keys of the clubs of a league of a new career. */
function keysOf(leagueApiId: number): string[] {
	if (leagueApiId === 140) return topKeys.slice(0, 20);
	if (leagueApiId === 141) return topKeys.slice(20);
	const group = SPANISH_GROUPS.find((g) => g.leagueApiId === leagueApiId);
	const size = CAREER_LEAGUE_SIZES[leagueApiId as CareerLeagueId];
	return Array.from({ length: size }, (_, i) =>
		group ? `${group.key}:${i + 1}` : `test:${leagueApiId}:${i + 1}`,
	);
}

/** Goals of a play-off match; level second legs need `extraTime` or `penalties`. */
export type Score = NonNullable<PlayoffMatch["result"]>;

/** Default: the away club of the first leg (the higher placed one) wins 0:1 and 0:0. */
const calmScore = (m: { round: number }): Score => ({
	homeGoals: 0,
	awayGoals: m.round % 2,
	extraTime: false,
});

export class CareerSeason {
	/** Club ids per league, champion first. */
	readonly tables: Record<number, number[]> = {};
	readonly playoffs: SeasonOutcome["playoffs"] = [];
	private readonly keys: string[] = [];
	private nextFixture = 100_000;

	constructor(countries: string[] = ["England", "Spain"]) {
		// Ids by the registry, so a club has the same id with one country and with both.
		for (const { leagueApiId } of CAREER_LEAGUES)
			this.keys.push(...keysOf(leagueApiId));
		for (const { leagueApiId, country, tier } of CAREER_LEAGUES) {
			if (!countries.includes(country)) continue;
			const clubs = keysOf(leagueApiId).map((k) => this.id(k));
			this.tables[leagueApiId] =
				country === "Spain" ? this.calm(clubs, tier) : clubs;
		}
	}

	id(key: string): number {
		const i = this.keys.indexOf(key);
		if (i < 0) throw new Error(`no club ${key}`);
		return i + 1;
	}

	at(leagueApiId: number, place: number): number {
		return this.tables[leagueApiId]?.[place - 1] as number;
	}

	/** Moves a club to a place of its league; the others keep their order. */
	place(key: string, place: number): this {
		const club = this.id(key);
		for (const table of Object.values(this.tables)) {
			const from = table.indexOf(club);
			if (from < 0) continue;
			table.splice(from, 1);
			table.splice(place - 1, 0, club);
		}
		return this;
	}

	/** Senior and reserve teams in the middle of the table, where nothing happens. */
	private calm(clubs: number[], tier: number): number[] {
		const seniors = new Set(this.keys.map(seniorClubKeyOf));
		const tied = (c: number) => {
			const key = this.keys[c - 1] as string;
			return seniors.has(key) || seniorClubKeyOf(key) !== undefined;
		};
		const free = clubs.filter((c) => !tied(c));
		const tail = SPANISH_RULES[tier as 1].relegated + (tier === 4 ? 1 : 0);
		const end = free.length - tail;
		return [...free.slice(0, end), ...clubs.filter(tied), ...free.slice(end)];
	}

	/** Every pair met once and the better placed club won; the play-offs as far as they are played. */
	outcome(): SeasonOutcome {
		const fixtures = Object.entries(this.tables).flatMap(([league, table]) =>
			table.flatMap((homeClubId, i) =>
				table.slice(i + 1).map((awayClubId) => ({
					leagueApiId: Number(league),
					competitionSeasonId: Number(league),
					homeClubId,
					awayClubId,
					round: 1,
					kickoffAt: new Date(KICKOFF),
				})),
			),
		);
		return {
			fixtures: fixtures.map((f, i) => ({ fixtureId: i + 1, ...f })),
			results: fixtures.map((_, i) => ({
				fixtureId: i + 1,
				homeGoals: 1,
				awayGoals: 0,
			})),
			playoffs: this.playoffs,
			tiers: new Map(
				Object.keys(this.tables).map((l) => [
					Number(l),
					careerLeagueOf(Number(l)).tier,
				]),
			),
			clubs: this.keys.map((sourceKey, i) => ({
				clubId: i + 1,
				name: `Club ${sourceKey}`,
				sourceKey,
			})),
		};
	}

	/** Plays created competitions; `score` may return undefined for the default result. */
	play(
		plans: Pick<
			GameCompetitionPlan,
			"leagueApiId" | "squadSource" | "matches"
		>[],
		score: (m: {
			leagueApiId: number;
			round: number;
			home: number;
			away: number;
			seedDecides: boolean;
		}) => Score | undefined = () => undefined,
	): this {
		for (const { leagueApiId, squadSource, matches } of plans) {
			for (const m of matches) {
				const match = {
					leagueApiId,
					round: m.round,
					home: m.home,
					away: m.away,
					seedDecides: m.sourceKey.endsWith(":seed"),
				};
				this.playoffs.push({
					fixtureId: this.nextFixture++,
					leagueApiId,
					squadSource: squadSource ?? "game_playoff",
					round: m.round,
					homeClubId: m.home,
					awayClubId: m.away,
					kickoffAt: m.kickoffAt,
					result: score(match) ?? calmScore(m),
				});
			}
		}
		return this;
	}

	/** England's play-offs with the default results (the final: the listed away club wins). */
	playEngland(): this {
		for (const leagueApiId of [40, 41, 42]) {
			const add = (matches: { round: number; home: number; away: number }[]) =>
				this.play([
					{
						leagueApiId,
						matches: matches.map((m) => ({
							...m,
							kickoffAt: new Date(KICKOFF),
							sourceKey: "",
						})),
					},
				]);
			add(semiFinalMatches(leagueApiId, this.tables[leagueApiId] ?? []));
			add([
				finalMatchOf(
					this.playoffs.filter((m) => m.leagueApiId === leagueApiId),
				),
			]);
		}
		return this;
	}
}
