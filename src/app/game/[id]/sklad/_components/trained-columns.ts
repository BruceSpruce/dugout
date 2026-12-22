// Which columns of the squad table a season training gain feeds (derived from AGGREGATE_MODEL, so a
// change of the model changes the marks). No "use client": called by a server page too.

import {
	AGGREGATE_MODEL,
	type AttributeId,
	type Position,
} from "~/engine/attributes";

export type TrainedGain = { attribute: AttributeId; tenths: number };
export type TrainedColumn =
	| "attack"
	| "creativity"
	| "defense"
	| "goalkeeping"
	| "discipline"
	| "overall";

const AGGREGATES = ["attack", "creativity", "defense", "goalkeeping"] as const;
const AGGREGATE_COLUMNS = [...AGGREGATES, "discipline"] as const;

/** Does the attribute feed the aggregate column? */
function feeds(column: TrainedColumn, attribute: AttributeId): boolean {
	if (column === "discipline") return attribute === "discipline";
	if (column === "overall") return false;
	const weight = AGGREGATE_MODEL[column][attribute] ?? 0;
	if (weight > 0) return true;
	return (
		(column === "attack" || column === "defense") &&
		attribute === "heading" &&
		AGGREGATE_MODEL.headingWeight > 0
	);
}

/** The gains per table column they raise; only columns with at least one gain. */
export function trainedColumns(
	position: Position,
	gains: TrainedGain[],
): Partial<Record<TrainedColumn, TrainedGain[]>> {
	const out: Partial<Record<TrainedColumn, TrainedGain[]>> = {};
	for (const column of AGGREGATE_COLUMNS) {
		const hit = gains.filter((g) => feeds(column, g.attribute));
		if (hit.length > 0) out[column] = hit;
	}
	const weights = AGGREGATE_MODEL.overall[position];
	const overall = gains.filter((g) =>
		AGGREGATE_COLUMNS.some(
			(k) => (weights[k] ?? 0) > 0 && feeds(k, g.attribute),
		),
	);
	if (overall.length > 0) out.overall = overall;
	return out;
}
