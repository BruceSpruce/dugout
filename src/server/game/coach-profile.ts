// The human coach's profile (name, nationality, birth date) from the new-career form. Pure module.

export const COACH_AGE_MIN = 25;
export const COACH_AGE_MAX = 75;
export const COACH_AGE_DEFAULT = 40;

/**
 * Seat profile of the human coach: the trimmed names joined with one space (both empty =
 * `defaultName`) and a birth date on 1 January that makes him `age` in `seasonYear`
 * (ageAt counts full years on 1 July).
 */
export function humanCoachProfile(
	input: {
		firstName?: string;
		lastName?: string;
		nationality: string;
		age: number;
	},
	defaultName: string,
	seasonYear: number,
): { name: string; nationality: string; birthDate: string } {
	const name = [input.firstName?.trim(), input.lastName?.trim()]
		.filter((s): s is string => !!s)
		.join(" ");
	return {
		name: name || defaultName,
		nationality: input.nationality,
		birthDate: `${seasonYear - input.age}-01-01`,
	};
}
