// The human coach's profile (name, nationality, birth date) from the new-career form. Pure module.

import { drawCoachName } from "~/import/synthetic/coach-names";

export const COACH_AGE_MIN = 25;
export const COACH_AGE_MAX = 75;
export const COACH_AGE_DEFAULT = 40;

/**
 * Seat profile of the human coach: the trimmed names joined with one space (an empty part is
 * drawn from the nationality's name pool) and a birth date on 1 January that makes him `age` in
 * `seasonYear` (ageAt counts full years on 1 July).
 */
export function humanCoachProfile(
	input: {
		firstName?: string;
		lastName?: string;
		nationality: string;
		age: number;
	},
	rng: () => number,
	seasonYear: number,
): { name: string; nationality: string; birthDate: string } {
	const { firstName, lastName } = drawCoachName(rng, input.nationality, input);
	return {
		name: `${firstName} ${lastName}`,
		nationality: input.nationality,
		birthDate: `${seasonYear - input.age}-01-01`,
	};
}
