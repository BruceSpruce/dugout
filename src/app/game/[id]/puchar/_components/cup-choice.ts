// Which tab and country the cup screen shows for a cup, and which cup a click on them opens. Pure
// module: what is on the screen follows from the cup id alone, so `?cup=` always describes it.

import type { CareerCountry } from "~/engine/career-leagues";

/** The cups of one country by tab id (the cup id as text); the user's country is the first group. */
export type CupGroup<T extends { id: string } = { id: string }> = {
	country: CareerCountry;
	/** The cup opened with the country, one of `tabs`. */
	cup: string;
	tabs: T[];
};

/** Id of the tab with the cups of the other countries. */
export const OTHER_TAB = "other";

const has = (group: CupGroup, cup: string) =>
	group.tabs.some((t) => t.id === cup);

/** The country of a cup outside the user's country, else null. */
export function foreignCountryOf(
	groups: readonly CupGroup[],
	cup: string,
): CareerCountry | null {
	return groups.slice(1).find((g) => has(g, cup))?.country ?? null;
}

/** The tab of the first level that shows `cup`: its own one or "Other". */
export function tabOfCup(groups: readonly CupGroup[], cup: string): string {
	return foreignCountryOf(groups, cup) === null ? cup : OTHER_TAB;
}

/**
 * The cup a click on a tab of the first level opens; "Other" goes back to the last foreign cup seen
 * (`lastForeign`), the first time to the cup of the first other country.
 */
export function cupOfTab(
	groups: readonly CupGroup[],
	tab: string,
	lastForeign: string | null,
): string {
	if (tab !== OTHER_TAB) return tab;
	return lastForeign ?? groups[1]?.cup ?? tab;
}

/** The cup a click on a country opens; the country already shown keeps its cup (`current`). */
export function cupOfCountry(
	groups: readonly CupGroup[],
	country: CareerCountry,
	current: string,
): string {
	const group = groups.find((g) => g.country === country);
	return !group || has(group, current) ? current : group.cup;
}
