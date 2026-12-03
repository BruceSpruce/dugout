// Flashscore-style colour of a rating box. Pure module.

/**
 * Background of a rating box: blue for the best rating of the match, dark green from 8.0, green
 * from 7.0, orange from 6.0, red below; grey without a rating (below 10 minutes).
 */
export function ratingClass(rating: number | null, best: boolean): string {
	if (rating === null) return "bg-gray-500";
	if (best) return "bg-blue-600";
	if (rating >= 8) return "bg-green-800";
	if (rating >= 7) return "bg-green-500";
	if (rating >= 6) return "bg-orange-500";
	return "bg-red-600";
}
