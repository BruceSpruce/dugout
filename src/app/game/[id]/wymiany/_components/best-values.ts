// Which values of one compared attribute are the best ones.

import type { AttributeId } from "~/engine/attributes";
import { lowerIsBetter } from "../../_components/attribute-groups";

/** A value as the comparison shows it: one decimal. */
export function shownValue(value: number): number {
	return Math.round(value * 10) / 10;
}

/**
 * Indexes of the best values of one attribute, compared as shown; ties give all of them. Nothing
 * when every value is equal (also a single one).
 */
export function bestValueIndexes(
	id: AttributeId,
	values: readonly number[],
): number[] {
	const shown = values.map(shownValue);
	const best = lowerIsBetter(id) ? Math.min(...shown) : Math.max(...shown);
	if (shown.every((v) => v === best)) return [];
	return shown.flatMap((v, i) => (v === best ? [i] : []));
}
