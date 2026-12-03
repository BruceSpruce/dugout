// Fitted match-model parameters of the `generated` squad version for the four English tiers, so a
// user without an API key gets a calibrated model without running `--fit`.
// Fitted 2026-12-03 on a fresh no-key database with the event engine (match-simulation):
//   npm run calibration:report -- --league <39|40|41|42> --season 2024 --source generated --fit --seasons 100 --seed 1
// with seasons 100, seed 1.
// These values depend on the squad generator: refit and update this map after changing it.

export type GeneratedParams = { strengthBeta: number; logBaseGoals: number };

export const GENERATED_PARAMS: Readonly<Record<number, GeneratedParams>> = {
	39: { strengthBeta: 0.057396595702115846, logBaseGoals: 0.0162491505743564 },
	40: { strengthBeta: 0.055, logBaseGoals: -0.11073731613584059 },
	41: { strengthBeta: 0.06015855214391618, logBaseGoals: -0.11890458903525647 },
	42: {
		strengthBeta: 0.052611325050386015,
		logBaseGoals: -0.03585982155951054,
	},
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
