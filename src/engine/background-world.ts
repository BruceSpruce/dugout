// The background of a career on its own (generations:report --background): the leagues outside the
// market and the European pool chained over many seasons. The leagues play, develop and go through
// the generations with the same clubs every season; the pool plays nothing and only ages and renews
// its players. No windows, no paid training, no promotions, so nothing here depends on the countries
// of the market. The report and its gates are in generations-report.ts.
// Pure module: no imports outside src/engine/ (runs from the CLI for calibration).

import type { PlayerAttributes } from "./attributes";
import { bestEleven, lineupStrength } from "./club-strength";
import {
	type CoachSeason,
	DEFAULT_FIRST_YEAR,
	type DevelopmentLeague,
	type DevelopmentReportInput,
	developSquads,
	playLeagueSeason,
	ratingsCollector,
	type SeasonRatings,
} from "./development-report";
import {
	type AcademyStanding,
	planGenerations,
	withPoolRegulars,
} from "./generations";
import { deriveSeed } from "./live-match";
import {
	ageAt,
	coachDevelopmentOffsets,
	DEVELOPMENT_MODEL,
} from "./player-development";
import type { SeasonEngine } from "./season";
import { withPotentials } from "./training-report";

/** One background league, or the pool. */
export type BackgroundGroup = {
	name: string;
	clubs: { clubId: number; name: string }[];
	/** Set for a league that plays; null for the pool. */
	league: DevelopmentLeague | null;
};

export type BackgroundInput = Pick<
	DevelopmentReportInput,
	"squads" | "tactics" | "birthDates"
> & {
	groups: BackgroundGroup[];
	/** Standing of every club (place of 2024/25, offsets), which the academies of B follow. */
	standings: ReadonlyMap<number, AcademyStanding>;
};

/** One group as it starts a season (after the summer). */
export type BackgroundSeason = {
	/** Strength of the best eleven of every club, in the order of the group's clubs. */
	strengths: number[];
	/** Mean age over those elevens. */
	elevenAge: number;
	/** Smallest and largest squad. */
	minSquad: number;
	maxSquad: number;
	/** Players who joined in the summer before the season and the sum of their potentials. */
	joined: number;
	potentialSum: number;
};

/** One run: plain data only. */
export type BackgroundRun = {
	runSeed: number;
	/** [season index][group index]. */
	seasons: BackgroundSeason[][];
};

const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);
const mean = (xs: readonly number[]) => (xs.length ? sum(xs) / xs.length : 0);
/**
 * One run of the background. `anchored` false: every academy draws the potentials of its tier
 * (variant A). Same `runSeed` = same season 1 in both.
 */
export function simulateBackgroundRun(
	input: BackgroundInput,
	opts: {
		seasons: number;
		runSeed: number;
		anchored: boolean;
		firstYear?: number;
		engine?: SeasonEngine;
		/** Called with the squads of every season after the summer. */
		onSquads?: (
			season: number,
			squads: Map<number, PlayerAttributes[]>,
		) => void;
	},
): BackgroundRun {
	const { runSeed } = opts;
	const yearOf = (season: number) =>
		(opts.firstYear ?? DEFAULT_FIRST_YEAR) + season - 1;
	const world = withPotentials(input, yearOf(1), runSeed);
	const { birthDates } = world;
	let squads = world.squads;
	const clubs = input.groups.flatMap((g) =>
		g.clubs.map(({ clubId }) => ({
			clubId,
			tier: g.league?.tier ?? 1,
			...(opts.anchored ? { standing: input.standings.get(clubId) } : {}),
		})),
	);
	const names = new Map(
		input.groups.flatMap((g) => g.clubs.map((c) => [c.clubId, c.name])),
	);
	const poolClubs = input.groups.flatMap((g) =>
		g.league ? [] : g.clubs.map((c) => c.clubId),
	);
	let lastPlayerId = 0;
	for (const squad of squads.values()) {
		for (const p of squad) lastPlayerId = Math.max(lastPlayerId, p.playerId);
	}
	const ageOf = (playerId: number, season: number) =>
		ageAt(birthDates.get(playerId) ?? null, yearOf(season));

	// Ratings of the season being played; until the next one starts, of the finished one.
	let ratings: SeasonRatings = new Map();
	const seasons: BackgroundSeason[][] = [];
	for (let s = 1; s <= opts.seasons; s++) {
		const intake = new Map<number, number[]>();
		if (s > 1) {
			const ages = new Map<number, number | null>();
			for (const squad of squads.values()) {
				for (const p of squad) ages.set(p.playerId, ageOf(p.playerId, s));
			}
			const { retired, joined } = planGenerations({
				clubs,
				squads,
				ages,
				ratedApps: withPoolRegulars(
					new Map([...ratings].map(([id, r]) => [id, r.apps])),
					squads,
					poolClubs,
				),
				injuredFor: new Map(),
				seasonYear: yearOf(s),
				seedOf: (stream, id) => deriveSeed(runSeed, stream, s, id),
			});
			const gone = new Set(retired.map((p) => p.playerId));
			squads = new Map(
				[...squads].map(([clubId, squad]) => [
					clubId,
					squad.filter((p) => !gone.has(p.playerId)),
				]),
			);
			for (const { no: _no, age: _age, birthDate, ...player } of joined) {
				const playerId = ++lastPlayerId;
				birthDates.set(playerId, birthDate);
				squads
					.get(player.clubId)
					?.push({ ...player, playerId, name: `#${playerId}` });
				const potentials = intake.get(player.clubId) ?? [];
				potentials.push(player.potential);
				intake.set(player.clubId, potentials);
			}
		}
		opts.onSquads?.(s, squads);
		seasons.push(
			input.groups.map((g) => {
				const own = g.clubs.map((c) => squads.get(c.clubId) ?? []);
				const elevens = own.map((squad) => bestEleven(squad));
				const potentials = g.clubs.flatMap((c) => intake.get(c.clubId) ?? []);
				return {
					strengths: elevens.map(lineupStrength),
					elevenAge: mean(
						elevens
							.flat()
							.map((p) => ageOf(p.playerId, s) ?? DEVELOPMENT_MODEL.unknownAge),
					),
					minSquad: Math.min(...own.map((squad) => squad.length)),
					maxSquad: Math.max(...own.map((squad) => squad.length)),
					joined: potentials.length,
					potentialSum: sum(potentials),
				};
			}),
		);

		ratings = new Map();
		const onAppearance = ratingsCollector(ratings);
		const seats: CoachSeason[] = [];
		for (const { league, clubs: own } of input.groups) {
			if (!league) continue;
			const played = playLeagueSeason({
				league,
				clubIds: own.map((c) => c.clubId),
				names,
				season: s,
				runSeed,
				squads,
				develop: true,
				...(input.tactics ? { tactics: input.tactics } : {}),
				...(opts.engine ? { engine: opts.engine } : {}),
				onAppearance,
			});
			seats.push(...played.seats);
		}
		// The clubs of the pool have no coach: offset 0, as in a career.
		const offsets = coachDevelopmentOffsets(seats);
		squads = developSquads(squads, {
			season: s,
			year: yearOf(s),
			runSeed,
			birthDates,
			ratings,
			coachOffsetOf: (clubId) => offsets.get(clubId) ?? 0,
		});
	}
	return { runSeed, seasons };
}
