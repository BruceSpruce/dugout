// Test data only: the input of the world reports in memory, the career world of CareerSeason
// (England and Spain, or the countries asked for) with 15 flat players per club.

import { flatValues } from "~/engine/__fixtures__/attribute-values";
import {
	aggregateAttributes,
	type PlayerAttributes,
	type Position,
} from "~/engine/attributes";
import {
	byCareerLeague,
	type CareerCountry,
	careerLeagueOf,
} from "~/engine/career-leagues";
import type { DevelopmentReportInput } from "~/engine/development-report";
import type { CareerLeagueId } from "~/engine/season-transition";
import { spanishClubDataOf } from "~/server/game/transition";
import { CareerSeason } from "./career-season";

const SPEC: [Position, number][] = [
	["Goalkeeper", 2],
	["Defender", 5],
	["Midfielder", 5],
	["Attacker", 3],
];

/**
 * Strength falls with the tier and the start place; `levels` sets it for single clubs. A club and
 * its players have the same ids with one country and with both.
 */
export function reportWorld(
	countries: CareerCountry[],
	levels: ReadonlyMap<number, number> = new Map(),
): DevelopmentReportInput {
	const season = new CareerSeason(countries);
	const names = new Map(
		season.outcome().clubs.map((c) => [c.clubId, c.name] as const),
	);
	const squads = new Map<number, PlayerAttributes[]>();
	const birthDates = new Map<number, string | null>();
	const leagues = byCareerLeague(season.tables)
		.map(([id, table]) => ({ ...careerLeagueOf(id), table }))
		.map(({ leagueApiId, tier, table }) => {
			table.forEach((clubId, k) => {
				const level = levels.get(clubId) ?? 80 - tier * 8 - k * 0.5;
				const positions = SPEC.flatMap(([position, n]) =>
					Array.from({ length: n }, (_, i) => ({ position, i })),
				);
				squads.set(
					clubId,
					positions.map(({ position, i }, nr) => {
						const playerId = clubId * 100 + nr;
						const values = flatValues(level - i);
						birthDates.set(playerId, "1998-03-15");
						return {
							playerId,
							name: `P${playerId}`,
							clubId,
							position,
							minutes: 2000,
							...aggregateAttributes(values, position),
							values,
							heightCm: null,
						};
					}),
				);
			});
			return {
				leagueApiId: leagueApiId as CareerLeagueId,
				tier,
				clubs: table.map((clubId) => ({
					clubId,
					name: names.get(clubId) ?? "",
				})),
			};
		});
	const spanish = leagues
		.filter((l) => careerLeagueOf(l.leagueApiId).country === "Spain")
		.flatMap((l) => l.clubs.map((c) => c.clubId));
	return {
		leagues,
		squads,
		birthDates,
		...(spanish.length > 0
			? { spain: spanishClubDataOf(spanish, season.outcome().clubs) }
			: {}),
	};
}
