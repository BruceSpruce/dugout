// Average match ratings of the players of one league season (the "Ratings" tab). Pure module, no DB.

export type RatingInput = {
	playerId: number;
	playerName: string;
	clubId: number;
	/** Matches with a rating (null ratings are not counted). */
	ratedApps: number;
	/** Sum of the ratings in tenths (30-100 per match). */
	ratingTenthsSum: number;
};

export type LeagueRatingRow = {
	playerId: number;
	name: string;
	clubId: number;
	ratedApps: number;
	/** Average rating, 3.0-10.0. */
	avg: number;
};

export const RATINGS_MAX_MIN_APPS = 10;

/** Rated matches needed to be listed: a third of the rounds played, 1 to 10. */
export function ratingsMinApps(roundsPlayed: number): number {
	return Math.min(
		RATINGS_MAX_MIN_APPS,
		Math.max(1, Math.ceil(roundsPlayed / 3)),
	);
}

/** Players with enough rated matches; average desc, then rated matches desc, then name. */
export function leagueRatings(
	rows: readonly RatingInput[],
	roundsPlayed: number,
): LeagueRatingRow[] {
	const minApps = ratingsMinApps(roundsPlayed);
	return rows
		.filter((r) => r.ratedApps >= minApps && r.ratedApps > 0)
		.map((r) => ({
			playerId: r.playerId,
			name: r.playerName,
			clubId: r.clubId,
			ratedApps: r.ratedApps,
			avg: r.ratingTenthsSum / r.ratedApps / 10,
		}))
		.sort(
			(a, b) =>
				b.avg - a.avg ||
				b.ratedApps - a.ratedApps ||
				a.name.localeCompare(b.name),
		);
}
