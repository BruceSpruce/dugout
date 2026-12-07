// Flashscore-style colour of a rating box. Pure module.

/**
 * Background of a rating box: blue for the best rating of the match, dark green from 8.0, green
 * from 7.0, orange from 6.0, red below; grey without a rating (below 10 minutes).
 */
export function ratingClass(rating: number | null, best: boolean): string {
	if (rating === null) return "bg-rating-none";
	if (best) return "bg-rating-best";
	if (rating >= 8) return "bg-rating-top";
	if (rating >= 7) return "bg-rating-high";
	if (rating >= 6) return "bg-rating-mid";
	return "bg-rating-low";
}
