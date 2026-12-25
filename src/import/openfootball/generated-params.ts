// Fitted match-model parameters of the `generated` squad version for the four English tiers, so a
// user without an API key gets a calibrated model without running `--fit`.
// Fitted 2026-12-25 on a fresh no-key database with the substitutes' boost (sub-impulse-cards):
//   npm run calibration:report -- --league <39|40|41|42> --season 2024 --source generated --fit --seasons 100 --seed 1
// with seasons 100, seed 1.
// These values depend on the squad generator: refit and update this map after changing it.

export type GeneratedParams = { strengthBeta: number; logBaseGoals: number };

export const GENERATED_PARAMS: Readonly<Record<number, GeneratedParams>> = {
	39: { strengthBeta: 0.0666229053201139, logBaseGoals: -0.007634886449821472 },
	40: { strengthBeta: 0.0627854992916041, logBaseGoals: -0.14403549333663312 },
	41: { strengthBeta: 0.07172794118225888, logBaseGoals: -0.16081227984315655 },
	42: { strengthBeta: 0.055, logBaseGoals: -0.03281348756510312 },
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
