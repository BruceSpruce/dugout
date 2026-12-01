// Fitted match-model parameters of the `generated` squad version for the four English tiers, so a
// user without an API key gets a calibrated model without running `--fit`.
// Fitted 2026-12-01 on a fresh no-key database:
//   FIT=1 SOURCE=generated MARK_READY=0 bash scripts/calibrate-all.sh
//   (for 39 also: npm run calibration:report -- --league 39 --season 2024 --source generated --fit --seasons 100 --seed 1)
// with seasons 100, seed 1.
// These values depend on the squad generator: refit and update this map after changing it.

export type GeneratedParams = { strengthBeta: number; logBaseGoals: number };

export const GENERATED_PARAMS: Readonly<Record<number, GeneratedParams>> = {
	39: { strengthBeta: 0.055, logBaseGoals: 0.013768767494041281 },
	40: {
		strengthBeta: 0.056589171159349236,
		logBaseGoals: -0.10750987663216517,
	},
	41: { strengthBeta: 0.05629924237967991, logBaseGoals: -0.08577632388228237 },
	42: {
		strengthBeta: 0.045034055975207044,
		logBaseGoals: -0.002625275490186353,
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
