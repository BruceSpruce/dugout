// The human coach's profile (name, nationality, birth date) from the new-career form. Pure module.

import { NATIONALITIES } from "~/i18n/nationality";
import { drawCoachName, hasOwnNamePool } from "~/import/synthetic/coach-names";

export const COACH_AGE_MIN = 25;
export const COACH_AGE_MAX = 75;
export const COACH_AGE_DEFAULT = 40;

/** Uniform draw over the nationalities with a name pool of their own; England when none is eligible. */
export function drawCoachNationality(
	rng: () => number,
	nationalities: readonly string[] = NATIONALITIES,
): string {
	const eligible = nationalities.filter(hasOwnNamePool);
	return (
		eligible[
			Math.min(eligible.length - 1, Math.floor(rng() * eligible.length))
		] ?? "England"
	);
}

/** Bell-shaped age (mean of three uniform draws over the range, mean 50), always inside the range. */
export function drawCoachAge(rng: () => number): number {
	const span = COACH_AGE_MAX - COACH_AGE_MIN;
	const mean = ((rng() + rng() + rng()) / 3) * span + COACH_AGE_MIN;
	return Math.min(COACH_AGE_MAX, Math.max(COACH_AGE_MIN, Math.round(mean)));
}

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
