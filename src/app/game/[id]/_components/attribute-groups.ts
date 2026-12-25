import type { AttributeId } from "~/engine/attributes";

/** Display groups: the order of the sections and of the rows inside them. */
export const ATTRIBUTE_GROUPS = [
	{
		id: "attack",
		attributes: ["finishing", "shooting", "penalties", "heading"],
	},
	{ id: "creativity", attributes: ["passing", "keyPassing", "dribbling"] },
	{
		id: "defense",
		attributes: ["tackling", "interceptions", "duels", "marking"],
	},
	{
		id: "goalkeeping",
		attributes: ["shotStopping", "penaltySaving", "sweeping"],
	},
	{
		id: "physical",
		attributes: ["pace", "stamina", "discipline", "injuryProneness"],
	},
] as const satisfies readonly {
	id: string;
	attributes: readonly AttributeId[];
}[];

/** True when a higher value is worse for the player. */
export function lowerIsBetter(id: AttributeId): boolean {
	return id === "injuryProneness";
}
