// Fitted match-model parameters of the `generated` squad version for tiers 1-4 of England and Spain
// and the five background leagues, so a user without an API key gets a calibrated model without running `--fit`. Written where the
// database has null: by open:load, and by pool:generate for the Spanish tiers 3 and 4. The pool
// groups of both countries stay on MATCH_MODEL.
// 39-42 fitted 2026-12-25 on a fresh no-key database with the substitutes' boost (sub-impulse-cards):
//   npm run calibration:report -- --league <39|40|41|42> --season 2024 --source generated --fit --seasons 100 --seed 1
// with seasons 100, seed 1. Spain fitted 2026-12-26 with the same command and league; 435, 436 and
// 875-879 have no results and aim at the fixed target of their tier (engine/calibration-targets.ts).
// Tier 3 has a lower strengthBeta than tier 4 although it is the stronger league: its real points
// spread (7.9, tier 4 12.9) is about what chance alone gives, see STRENGTH_SPREAD in world/spain.ts.
// 135, 78, 61, 88 and 94 fitted 2027-01-01 with the same command and the strength offsets of their
// leagues (strengthOffset in engine/career-leagues.ts): refit them after changing an offset too.
// These values depend on the squad generator: refit and update this map after changing it.

export type GeneratedParams = { strengthBeta: number; logBaseGoals: number };

export const GENERATED_PARAMS: Readonly<Record<number, GeneratedParams>> = {
	39: { strengthBeta: 0.0666229053201139, logBaseGoals: -0.007634886449821472 },
	40: { strengthBeta: 0.0627854992916041, logBaseGoals: -0.14403549333663312 },
	41: { strengthBeta: 0.07172794118225888, logBaseGoals: -0.16081227984315655 },
	42: { strengthBeta: 0.055, logBaseGoals: -0.03281348756510312 },
	140: {
		strengthBeta: 0.06294853417658845,
		logBaseGoals: -0.12913975541399064,
	},
	141: { strengthBeta: 0.06213237082841149, logBaseGoals: -0.1324579494849078 },
	435: {
		strengthBeta: 0.020089353654242057,
		logBaseGoals: 0.02782146542954122,
	},
	436: {
		strengthBeta: 0.030075233676453535,
		logBaseGoals: 0.05356971388699039,
	},
	875: {
		strengthBeta: 0.055287818957120205,
		logBaseGoals: -0.0982108292698524,
	},
	876: { strengthBeta: 0.055, logBaseGoals: -0.13829300479984058 },
	877: { strengthBeta: 0.055, logBaseGoals: -0.15607339726415126 },
	878: {
		strengthBeta: 0.057966454657545734,
		logBaseGoals: -0.13418652051578378,
	},
	879: { strengthBeta: 0.055, logBaseGoals: -0.14372648034294735 },
	135: { strengthBeta: 0.07209337432734002, logBaseGoals: -0.2057352889198131 },
	78: { strengthBeta: 0.05657122383709286, logBaseGoals: 0.14529318530029273 },
	61: { strengthBeta: 0.05030387765917767, logBaseGoals: 0.09910611869407104 },
	88: { strengthBeta: 0.055, logBaseGoals: 0.046119106670999846 },
	94: { strengthBeta: 0.07345491052080869, logBaseGoals: -0.12160666179277368 },
};

export type StoredParams = {
	strengthBeta: number | null;
	logBaseGoals: number | null;
};

/**
 * Parameters a generated version should hold after open:load or pool:generate: values already stored (e.g. from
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
