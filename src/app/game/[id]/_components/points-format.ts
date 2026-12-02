// Number formats of the coach points. Plain module, so server and client components share it.

/**
 * Format options of a points delta: signed, one decimal below 10 points, none from 10 (judged
 * after rounding, so 9.96 is "+10").
 */
export function deltaFormat(delta: number) {
	const digits = Math.round(Math.abs(delta) * 10) < 100 ? 1 : 0;
	return {
		minimumFractionDigits: digits,
		maximumFractionDigits: digits,
		signDisplay: "exceptZero",
	} as const;
}

/** Format options of the coach effect: signed, always one decimal (the effect is at most +-1). */
export const effectFormat = {
	minimumFractionDigits: 1,
	maximumFractionDigits: 1,
	signDisplay: "exceptZero",
} as const;

/** Colour of an effect: same rule as a delta (shown zero is neutral). */
export const effectClass = (effect: number): string => deltaClass(effect);

/** Colour of a delta by what is shown: a delta displayed as zero is neutral. */
export function deltaClass(delta: number): string {
	if (Math.round(Math.abs(delta) * 10) === 0) return "text-green-100";
	return delta > 0 ? "text-green-400" : "text-red-400";
}

/** A points total at the shown precision (one decimal at most), never "-0". */
export const roundPoints = (points: number): number =>
	Math.round(points * 10) / 10 + 0;
