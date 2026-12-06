// Fitted match-model parameters of the `generated` squad version for the four English tiers, so a
// user without an API key gets a calibrated model without running `--fit`.
// Fitted 2026-12-06 on a fresh no-key database with linear fitness (lineup-subs-hints):
//   npm run calibration:report -- --league <39|40|41|42> --season 2024 --source generated --fit --seasons 100 --seed 1
// with seasons 100, seed 1.
// These values depend on the squad generator: refit and update this map after changing it.

export type GeneratedParams = { strengthBeta: number; logBaseGoals: number };

export const GENERATED_PARAMS: Readonly<Record<number, GeneratedParams>> = {
	39: {
		strengthBeta: 0.06699134627370174,
		logBaseGoals: -0.010166215175657772,
	},
	40: { strengthBeta: 0.06365637522681292, logBaseGoals: -0.14802397809142737 },
	41: { strengthBeta: 0.07132930917658234, logBaseGoals: -0.1584857345834722 },
	42: { strengthBeta: 0.055, logBaseGoals: -0.032762732584759785 },
};

export type StoredParams = {
	strengthBeta: number | null;
	logBaseGoals: number | null;
};

/**
 * Parameters a generated version should hold after open:load: values already stored (e.g. from
 * `--fit`) win, null or missing ones come from the constants; a league outside the map stays null.
 */
export function resolveGeneratedParams(
	leagueApiId: number,
	existing: StoredParams | undefined,
	constants: Readonly<Record<number, GeneratedParams>> = GENERATED_PARAMS,
): StoredParams {
	const c = constants[leagueApiId];
	return {
		strengthBeta: existing?.strengthBeta ?? c?.strengthBeta ?? null,
		logBaseGoals: existing?.logBaseGoals ?? c?.logBaseGoals ?? null,
	};
}
