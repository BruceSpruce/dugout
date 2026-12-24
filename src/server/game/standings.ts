// League standings in the flashscore layout: table, form, over/under, HT/FT and top scorers for the
// filters all/home/away. Pure module over one season of the game's own results, no DB.

import {
	type LeagueRatingRow,
	leagueRatings,
	type RatingInput,
	ratingsMinApps,
} from "./league-ratings";

export type StandingsFilter = "all" | "home" | "away";
export const STANDINGS_FILTERS: StandingsFilter[] = ["all", "home", "away"];

export type FormResult = "W" | "D" | "L";

export type HtftCombo =
	| "WW"
	| "WD"
	| "WL"
	| "DW"
	| "DD"
	| "DL"
	| "LW"
	| "LD"
	| "LL";
export const HTFT_COMBOS: HtftCombo[] = [
	"WW",
	"WD",
	"WL",
	"DW",
	"DD",
	"DL",
	"LW",
	"LD",
	"LL",
];

export const OVER_UNDER_THRESHOLDS = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5];

/** Goals scored up to and including this minute count towards the half-time score. */
const HALF_TIME_MINUTE = 45;
const FORM_LENGTH = 5;

export type StandingsClub = {
	clubId: number;
	name: string;
	code: string | null;
	logoUrl: string | null;
	country: string | null;
};

export type StandingsFixture = {
	fixtureId: number;
	round: number;
	homeClubId: number;
	awayClubId: number;
	kickoffAt?: Date;
};

export type StandingsResult = {
	fixtureId: number;
	homeGoals: number;
	awayGoals: number;
};

export type StandingsGoal = {
	fixtureId: number;
	minute: number;
	side: "home" | "away";
	playerId: number | null;
	playerName?: string | null;
};

export type StandingRow = {
	position: number;
	clubId: number;
	name: string;
	code: string | null;
	logoUrl: string | null;
	country: string | null;
	played: number;
	won: number;
	drawn: number;
	lost: number;
	goalsFor: number;
	goalsAgainst: number;
	goalDiff: number;
	points: number;
	/** Up to 5 latest results in this filter, newest first. */
	form: FormResult[];
	/** The matches behind `form`, same order (tooltip: who played whom and the score). */
	formMatches: FormMatch[];
	/** The club's next match exists and matches the filter (the "?" square). */
	next: boolean;
	/** That next match when `next` (tooltip). */
	nextMatch: {
		home: string;
		away: string;
		homeClubId: number;
		awayClubId: number;
	} | null;
};

export type FormMatch = {
	home: string;
	away: string;
	/** Club ids of both sides (the table frames their rows when the form box is hovered). */
	homeClubId: number;
	awayClubId: number;
	homeGoals: number;
	awayGoals: number;
};

export type OverUnderRow = {
	clubId: number;
	played: number;
	over: number;
	under: number;
	goalsTotal: number;
};

export type HtftRow = {
	clubId: number;
	played: number;
	counts: Record<HtftCombo, number>;
};

export type ScorerRow = {
	rank: number;
	playerId: number;
	name: string;
	clubId: number;
	goals: number;
};

export type Standings = {
	table: Record<StandingsFilter, StandingRow[]>;
	/**
	 * Flashscore "Form" tab: the same rows counted from each club's last FORM_LENGTH matches of the
	 * filter only (points, goals, W/D/L), sorted by them.
	 */
	formTable: Record<StandingsFilter, StandingRow[]>;
	overUnder: Record<
		StandingsFilter,
		{ threshold: number; rows: OverUnderRow[] }[]
	>;
	htft: Record<StandingsFilter, HtftRow[]>;
	scorers: ScorerRow[];
	/** Players with enough rated matches, best average first (the "Ratings" tab). */
	ratings: LeagueRatingRow[];
	/** Rated matches a player needs to be listed in `ratings`. */
	ratingsMinApps: number;
	/** Smallest round from which every played match has complete goal data; null when all do. */
	dataFromRound: number | null;
};

/** One played match from the point of view of one club. */
type ClubMatch = {
	fixtureId: number;
	round: number;
	kickoff: number;
	home: boolean;
	opponentId: number;
	goalsFor: number;
	goalsAgainst: number;
	/** Half-time score, only when the match has complete goal data. */
	ht: { goalsFor: number; goalsAgainst: number } | null;
};

const outcome = (gf: number, ga: number): FormResult =>
	gf > ga ? "W" : gf === ga ? "D" : "L";

const inFilter = (filter: StandingsFilter, home: boolean): boolean =>
	filter === "all" || (filter === "home") === home;

/**
 * Builds every tab for every filter at once (20–24 clubs, ~1000 goals: cheap in memory).
 * `nextFixtures`: unplayed fixtures in play order; each club's first one drives its "?" square.
 * Omit it for a finished season (no "?").
 */
export function buildStandings(input: {
	clubs: StandingsClub[];
	fixtures: StandingsFixture[];
	results: StandingsResult[];
	goals: StandingsGoal[];
	/** Per-player rating totals of the league season; omitted = none. */
	ratings?: RatingInput[];
	nextFixtures?: { homeClubId: number; awayClubId: number }[];
}): Standings {
	const fixtureById = new Map(input.fixtures.map((f) => [f.fixtureId, f]));
	const goalsByFixture = new Map<number, StandingsGoal[]>();
	for (const g of input.goals) {
		const list = goalsByFixture.get(g.fixtureId) ?? [];
		list.push(g);
		goalsByFixture.set(g.fixtureId, list);
	}

	const matches = new Map<number, ClubMatch[]>(
		input.clubs.map((c) => [c.clubId, []]),
	);
	let lastIncompleteRound: number | null = null;
	for (const r of input.results) {
		const f = fixtureById.get(r.fixtureId);
		if (!f) continue;
		const goals = goalsByFixture.get(r.fixtureId) ?? [];
		const complete = goals.length === r.homeGoals + r.awayGoals;
		if (!complete) {
			lastIncompleteRound = Math.max(lastIncompleteRound ?? 0, f.round);
		}
		const htHome = goals.filter(
			(g) => g.side === "home" && g.minute <= HALF_TIME_MINUTE,
		).length;
		const htAway = goals.filter(
			(g) => g.side === "away" && g.minute <= HALF_TIME_MINUTE,
		).length;
		const kickoff = f.kickoffAt?.getTime() ?? 0;
		matches.get(f.homeClubId)?.push({
			fixtureId: f.fixtureId,
			round: f.round,
			kickoff,
			home: true,
			opponentId: f.awayClubId,
			goalsFor: r.homeGoals,
			goalsAgainst: r.awayGoals,
			ht: complete ? { goalsFor: htHome, goalsAgainst: htAway } : null,
		});
		matches.get(f.awayClubId)?.push({
			fixtureId: f.fixtureId,
			round: f.round,
			kickoff,
			home: false,
			opponentId: f.homeClubId,
			goalsFor: r.awayGoals,
			goalsAgainst: r.homeGoals,
			ht: complete ? { goalsFor: htAway, goalsAgainst: htHome } : null,
		});
	}
	// Newest first: by round, then kickoff, then fixture id.
	for (const list of matches.values()) {
		list.sort(
			(a, b) =>
				b.round - a.round || b.kickoff - a.kickoff || b.fixtureId - a.fixtureId,
		);
	}

	const clubName = new Map(input.clubs.map((c) => [c.clubId, c.name]));
	const nameOf = (id: number) => clubName.get(id) ?? "?";
	const nextOf = new Map<number, NextMatch>();
	for (const f of input.nextFixtures ?? []) {
		const m = {
			home: nameOf(f.homeClubId),
			away: nameOf(f.awayClubId),
			homeClubId: f.homeClubId,
			awayClubId: f.awayClubId,
		};
		if (!nextOf.has(f.homeClubId))
			nextOf.set(f.homeClubId, { ...m, isHome: true });
		if (!nextOf.has(f.awayClubId))
			nextOf.set(f.awayClubId, { ...m, isHome: false });
	}

	const table = {} as Standings["table"];
	const formTable = {} as Standings["formTable"];
	const overUnder = {} as Standings["overUnder"];
	const htft = {} as Standings["htft"];
	for (const filter of STANDINGS_FILTERS) {
		const ranked = (limit?: number) =>
			input.clubs
				.map((c) =>
					tableRow(
						c,
						matches.get(c.clubId) ?? [],
						filter,
						nextOf,
						nameOf,
						limit,
					),
				)
				.sort(
					(a, b) =>
						b.points - a.points ||
						b.goalDiff - a.goalDiff ||
						b.goalsFor - a.goalsFor ||
						a.name.localeCompare(b.name),
				)
				.map((r, i) => ({ ...r, position: i + 1 }));
		const rows = ranked();
		table[filter] = rows;
		formTable[filter] = ranked(FORM_LENGTH);
		const names = new Map(rows.map((r) => [r.clubId, r.name]));

		overUnder[filter] = OVER_UNDER_THRESHOLDS.map((threshold) => ({
			threshold,
			rows: rows
				.map((r) => {
					const list = (matches.get(r.clubId) ?? []).filter((m) =>
						inFilter(filter, m.home),
					);
					const over = list.filter(
						(m) => m.goalsFor + m.goalsAgainst > threshold,
					).length;
					return {
						clubId: r.clubId,
						played: list.length,
						over,
						under: list.length - over,
						goalsTotal: list.reduce(
							(s, m) => s + m.goalsFor + m.goalsAgainst,
							0,
						),
					};
				})
				.sort(
					(a, b) =>
						share(b) - share(a) ||
						(names.get(a.clubId) ?? "").localeCompare(
							names.get(b.clubId) ?? "",
						),
				),
		}));

		htft[filter] = rows.map((r) => {
			const counts = Object.fromEntries(
				HTFT_COMBOS.map((c) => [c, 0]),
			) as Record<HtftCombo, number>;
			let played = 0;
			for (const m of matches.get(r.clubId) ?? []) {
				if (!m.ht || !inFilter(filter, m.home)) continue;
				played += 1;
				const combo =
					`${outcome(m.ht.goalsFor, m.ht.goalsAgainst)}${outcome(m.goalsFor, m.goalsAgainst)}` as HtftCombo;
				counts[combo] += 1;
			}
			return { clubId: r.clubId, played, counts };
		});
	}

	// League rounds played so far: the most matches of any club.
	const roundsPlayed = Math.max(
		0,
		...[...matches.values()].map((list) => list.length),
	);

	return {
		table,
		formTable,
		overUnder,
		htft,
		scorers: topScorers(input.goals, fixtureById),
		ratings: leagueRatings(input.ratings ?? [], roundsPlayed),
		ratingsMinApps: ratingsMinApps(roundsPlayed),
		dataFromRound:
			lastIncompleteRound === null ? null : lastIncompleteRound + 1,
	};
}

/** Play order of two fixtures: round, then kickoff, then fixture id. */
const compareFixtures = (a: StandingsFixture, b: StandingsFixture): number =>
	a.round - b.round ||
	(a.kickoffAt?.getTime() ?? 0) - (b.kickoffAt?.getTime() ?? 0) ||
	a.fixtureId - b.fixtureId;

const share = (r: OverUnderRow): number => (r.played ? r.over / r.played : 0);

type NextMatch = {
	home: string;
	away: string;
	homeClubId: number;
	awayClubId: number;
	isHome: boolean;
};

function tableRow(
	club: StandingsClub,
	all: ClubMatch[],
	filter: StandingsFilter,
	nextOf: Map<number, NextMatch>,
	nameOf: (clubId: number) => string,
	/** Count only the latest `limit` matches of the filter (the form table); all when undefined. */
	limit?: number,
): Omit<StandingRow, "position"> {
	const inScope = all.filter((m) => inFilter(filter, m.home));
	const list = limit === undefined ? inScope : inScope.slice(0, limit);
	let won = 0;
	let drawn = 0;
	let lost = 0;
	let goalsFor = 0;
	let goalsAgainst = 0;
	for (const m of list) {
		const o = outcome(m.goalsFor, m.goalsAgainst);
		if (o === "W") won += 1;
		else if (o === "D") drawn += 1;
		else lost += 1;
		goalsFor += m.goalsFor;
		goalsAgainst += m.goalsAgainst;
	}
	const next = nextOf.get(club.clubId);
	const hasNext = next !== undefined && inFilter(filter, next.isHome);
	const latest = list.slice(0, FORM_LENGTH);
	return {
		clubId: club.clubId,
		name: club.name,
		code: club.code,
		logoUrl: club.logoUrl,
		country: club.country,
		played: list.length,
		won,
		drawn,
		lost,
		goalsFor,
		goalsAgainst,
		goalDiff: goalsFor - goalsAgainst,
		points: won * 3 + drawn,
		form: latest.map((m) => outcome(m.goalsFor, m.goalsAgainst)),
		formMatches: latest.map((m) =>
			m.home
				? {
						home: club.name,
						away: nameOf(m.opponentId),
						homeClubId: club.clubId,
						awayClubId: m.opponentId,
						homeGoals: m.goalsFor,
						awayGoals: m.goalsAgainst,
					}
				: {
						home: nameOf(m.opponentId),
						away: club.name,
						homeClubId: m.opponentId,
						awayClubId: club.clubId,
						homeGoals: m.goalsAgainst,
						awayGoals: m.goalsFor,
					},
		),
		next: hasNext,
		nextMatch: hasNext
			? {
					home: next.home,
					away: next.away,
					homeClubId: next.homeClubId,
					awayClubId: next.awayClubId,
				}
			: null,
	};
}

/**
 * Goals with a known scorer; goals desc, then name; equal goals share the rank (1, 1, 3). The club
 * is the one of the player's latest goal (by round, then kickoff and fixture id): a player who
 * moved is listed once, with all his goals.
 */
export function topScorers(
	goals: StandingsGoal[],
	fixtureById: Map<number, StandingsFixture>,
): ScorerRow[] {
	const byPlayer = new Map<
		number,
		{ playerId: number; name: string; clubId: number; goals: number }
	>();
	const latestOf = new Map<number, StandingsFixture>();
	for (const g of goals) {
		if (g.playerId === null) continue;
		const f = fixtureById.get(g.fixtureId);
		if (!f) continue;
		const row = byPlayer.get(g.playerId) ?? {
			playerId: g.playerId,
			name: g.playerName ?? "",
			clubId: 0,
			goals: 0,
		};
		row.goals += 1;
		const latest = latestOf.get(g.playerId);
		if (!latest || compareFixtures(f, latest) >= 0) {
			latestOf.set(g.playerId, f);
			row.clubId = g.side === "home" ? f.homeClubId : f.awayClubId;
		}
		byPlayer.set(g.playerId, row);
	}
	const sorted = [...byPlayer.values()].sort(
		(a, b) => b.goals - a.goals || a.name.localeCompare(b.name),
	);
	return sorted.map((r, i) => {
		const firstWithGoals = sorted.findIndex((s) => s.goals === r.goals);
		return { ...r, rank: (firstWithGoals === -1 ? i : firstWithGoals) + 1 };
	});
}
