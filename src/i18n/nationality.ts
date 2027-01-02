// Nationality name (API-Football, English) -> ISO 3166-1 alpha-2 code (or GB-ENG / GB-SCT / GB-WLS /
// GB-NIR) and a flag emoji. Pure module. A new nationality from an import has to be added here
// (career:smoke reports the ones missing).

const CODES: Record<string, string> = {
	Albania: "AL",
	Algeria: "DZ",
	Andorra: "AD",
	Angola: "AO",
	"Antigua and Barbuda": "AG",
	Argentina: "AR",
	Armenia: "AM",
	Australia: "AU",
	Austria: "AT",
	Azerbaijan: "AZ",
	Barbados: "BB",
	Belarus: "BY",
	Belgium: "BE",
	Benin: "BJ",
	Bermuda: "BM",
	Bonaire: "BQ",
	"Bosnia and Herzegovina": "BA",
	Brazil: "BR",
	Bulgaria: "BG",
	"Burkina Faso": "BF",
	Burundi: "BI",
	Cameroon: "CM",
	Canada: "CA",
	"Cape Verde": "CV",
	"Central African Republic": "CF",
	Chile: "CL",
	Colombia: "CO",
	Comoros: "KM",
	Congo: "CG",
	"Congo DR": "CD",
	"Costa Rica": "CR",
	"Côte d'Ivoire": "CI",
	Croatia: "HR",
	Cuba: "CU",
	Curaçao: "CW",
	Cyprus: "CY",
	Czechia: "CZ",
	"Czech Republic": "CZ",
	Denmark: "DK",
	"Dominican Republic": "DO",
	Ecuador: "EC",
	Egypt: "EG",
	England: "GB-ENG",
	"Equatorial Guinea": "GQ",
	Estonia: "EE",
	"Faroe Islands": "FO",
	Finland: "FI",
	France: "FR",
	"French Guiana": "GF",
	Gabon: "GA",
	Gambia: "GM",
	Georgia: "GE",
	Germany: "DE",
	Ghana: "GH",
	Gibraltar: "GI",
	"Great Britain": "GB",
	Greece: "GR",
	Grenada: "GD",
	Guadeloupe: "GP",
	Guatemala: "GT",
	Guinea: "GN",
	"Guinea-Bissau": "GW",
	Guyana: "GY",
	Haiti: "HT",
	Honduras: "HN",
	Hungary: "HU",
	Iceland: "IS",
	Indonesia: "ID",
	Iran: "IR",
	Iraq: "IQ",
	Israel: "IL",
	Italy: "IT",
	Jamaica: "JM",
	Japan: "JP",
	Jordan: "JO",
	Kazakhstan: "KZ",
	Kenya: "KE",
	"Korea Republic": "KR",
	Kosovo: "XK",
	Latvia: "LV",
	Lebanon: "LB",
	Libya: "LY",
	Lithuania: "LT",
	Luxembourg: "LU",
	Madagascar: "MG",
	Mali: "ML",
	Malta: "MT",
	Martinique: "MQ",
	Mauritania: "MR",
	Mexico: "MX",
	Moldova: "MD",
	Montenegro: "ME",
	Montserrat: "MS",
	Morocco: "MA",
	Mozambique: "MZ",
	Namibia: "NA",
	Netherlands: "NL",
	"New Zealand": "NZ",
	Nigeria: "NG",
	"Northern Ireland": "GB-NIR",
	"North Macedonia": "MK",
	Norway: "NO",
	Panama: "PA",
	Paraguay: "PY",
	Peru: "PE",
	Philippines: "PH",
	Poland: "PL",
	Portugal: "PT",
	"Puerto Rico": "PR",
	"Republic of Ireland": "IE",
	Romania: "RO",
	Russia: "RU",
	"São Tomé e Príncipe": "ST",
	"Saudi Arabia": "SA",
	Scotland: "GB-SCT",
	Senegal: "SN",
	Serbia: "RS",
	"Sierra Leone": "SL",
	Slovakia: "SK",
	Slovenia: "SI",
	"South Africa": "ZA",
	Spain: "ES",
	"Sri Lanka": "LK",
	"St. Kitts and Nevis": "KN",
	"St. Lucia": "LC",
	Suriname: "SR",
	Sweden: "SE",
	Switzerland: "CH",
	Tanzania: "TZ",
	Thailand: "TH",
	Togo: "TG",
	"Trinidad and Tobago": "TT",
	Tunisia: "TN",
	Türkiye: "TR",
	Uganda: "UG",
	Ukraine: "UA",
	"United Arab Emirates": "AE",
	Uruguay: "UY",
	USA: "US",
	Uzbekistan: "UZ",
	Venezuela: "VE",
	Wales: "GB-WLS",
	Zambia: "ZM",
	Zimbabwe: "ZW",
};

/** Every nationality name of the map, for selects and input validation. */
export const NATIONALITIES: readonly string[] = Object.keys(CODES);

export function isKnownNationality(name: string): boolean {
	return Object.hasOwn(CODES, name);
}

/** Code of a nationality name; null for null and for names outside the map. */
export function nationalityCode(name: string | null): string | null {
	if (name === null) return null;
	return Object.hasOwn(CODES, name) ? (CODES[name] ?? null) : null;
}

const REGIONAL_INDICATOR_A = 0x1f1e6;
const TAG_BASE = 0xe0000;
const BLACK_FLAG = 0x1f3f4;
const CANCEL_TAG = 0xe007f;
/** Subregions that have an emoji tag sequence (Northern Ireland has none). */
const TAG_FLAGS = new Set(["GB-ENG", "GB-SCT", "GB-WLS"]);

/** Flag emoji of a code; null for GB-NIR, malformed and unknown codes. */
export function flagEmoji(code: string | null): string | null {
	if (code === null) return null;
	if (/^[A-Z]{2}$/.test(code)) {
		return String.fromCodePoint(
			...[...code].map(
				(c) => REGIONAL_INDICATOR_A + c.charCodeAt(0) - "A".charCodeAt(0),
			),
		);
	}
	if (TAG_FLAGS.has(code)) {
		const tag = code.replace("-", "").toLowerCase();
		return String.fromCodePoint(
			BLACK_FLAG,
			...[...tag].map((c) => TAG_BASE + c.charCodeAt(0)),
			CANCEL_TAG,
		);
	}
	return null;
}

/** Local picture of a flag that has no emoji (public/flags); null for every other code. */
export function flagImage(code: string | null): string | null {
	return code === "GB-NIR" ? "/flags/gb-nir.svg" : null;
}

/** Whether a table can draw a flag of the code (NationFlag); an <option> only has the emoji. */
export function hasFlag(code: string | null): boolean {
	return flagEmoji(code) !== null || flagImage(code) !== null;
}

/**
 * Localized country name: Intl.DisplayNames for two-letter codes only (it throws RangeError on
 * GB-ENG), subregions from `subregionNames` keyed by the full code; null when unknown.
 */
export function nationalityLabel(
	code: string | null,
	locale: string,
	subregionNames: Record<string, string>,
): string | null {
	if (code === null) return null;
	if (/^[A-Z]{2}$/.test(code)) {
		try {
			return (
				new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? null
			);
		} catch {
			return null;
		}
	}
	return Object.hasOwn(subregionNames, code)
		? (subregionNames[code] ?? null)
		: null;
}

/**
 * A player's name with his nationality as plain text (an <option>): the flag after the name, so
 * that typing the name still finds the option; without a flag the country name in brackets.
 */
export function withNationality(
	name: string,
	flag: string | null,
	label: string | null,
): string {
	if (flag) return `${name} ${flag}`;
	return label ? `${name} (${label})` : name;
}
