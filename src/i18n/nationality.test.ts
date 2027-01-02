import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { CAREER_COUNTRIES } from "~/engine/career-leagues";
import en from "../../messages/en.json";
import pl from "../../messages/pl.json";

import {
	flagEmoji,
	flagImage,
	hasFlag,
	nationalityCode,
	nationalityLabel,
	withNationality,
} from "./nationality";

// Every distinct dugout_player.nationality value of the database (142), taken once by query.
const DB_NATIONALITIES = [
	"Albania",
	"Algeria",
	"Andorra",
	"Angola",
	"Antigua and Barbuda",
	"Argentina",
	"Armenia",
	"Australia",
	"Austria",
	"Barbados",
	"Belarus",
	"Belgium",
	"Benin",
	"Bermuda",
	"Bonaire",
	"Bosnia and Herzegovina",
	"Brazil",
	"Bulgaria",
	"Burkina Faso",
	"Burundi",
	"Cameroon",
	"Canada",
	"Cape Verde",
	"Central African Republic",
	"Chile",
	"Colombia",
	"Comoros",
	"Congo",
	"Congo DR",
	"Costa Rica",
	"Côte d'Ivoire",
	"Croatia",
	"Cuba",
	"Curaçao",
	"Cyprus",
	"Czechia",
	"Czech Republic",
	"Denmark",
	"Dominican Republic",
	"Ecuador",
	"Egypt",
	"England",
	"Equatorial Guinea",
	"Estonia",
	"Faroe Islands",
	"Finland",
	"France",
	"French Guiana",
	"Gabon",
	"Gambia",
	"Georgia",
	"Germany",
	"Ghana",
	"Gibraltar",
	"Great Britain",
	"Greece",
	"Grenada",
	"Guadeloupe",
	"Guatemala",
	"Guinea",
	"Guinea-Bissau",
	"Guyana",
	"Haiti",
	"Honduras",
	"Hungary",
	"Iceland",
	"Indonesia",
	"Iran",
	"Iraq",
	"Israel",
	"Italy",
	"Jamaica",
	"Japan",
	"Jordan",
	"Kenya",
	"Korea Republic",
	"Kosovo",
	"Latvia",
	"Lebanon",
	"Libya",
	"Lithuania",
	"Luxembourg",
	"Madagascar",
	"Mali",
	"Malta",
	"Martinique",
	"Mauritania",
	"Mexico",
	"Moldova",
	"Montenegro",
	"Montserrat",
	"Morocco",
	"Mozambique",
	"Namibia",
	"Netherlands",
	"New Zealand",
	"Nigeria",
	"Northern Ireland",
	"North Macedonia",
	"Norway",
	"Panama",
	"Paraguay",
	"Peru",
	"Philippines",
	"Poland",
	"Portugal",
	"Puerto Rico",
	"Republic of Ireland",
	"Romania",
	"Russia",
	"São Tomé e Príncipe",
	"Saudi Arabia",
	"Scotland",
	"Senegal",
	"Serbia",
	"Sierra Leone",
	"Slovakia",
	"Slovenia",
	"South Africa",
	"Spain",
	"Sri Lanka",
	"St. Kitts and Nevis",
	"St. Lucia",
	"Suriname",
	"Sweden",
	"Switzerland",
	"Tanzania",
	"Thailand",
	"Togo",
	"Trinidad and Tobago",
	"Tunisia",
	"Türkiye",
	"Uganda",
	"Ukraine",
	"United Arab Emirates",
	"Uruguay",
	"USA",
	"Uzbekistan",
	"Venezuela",
	"Wales",
	"Zambia",
	"Zimbabwe",
];

describe("nationalityCode", () => {
	it("maps all values of the database", () => {
		expect(DB_NATIONALITIES).toHaveLength(142);
		const missing = DB_NATIONALITIES.filter((n) => nationalityCode(n) === null);
		expect(missing).toEqual([]);
	});

	it("maps the British nations, aliases and Kosovo", () => {
		expect(nationalityCode("England")).toBe("GB-ENG");
		expect(nationalityCode("Scotland")).toBe("GB-SCT");
		expect(nationalityCode("Wales")).toBe("GB-WLS");
		expect(nationalityCode("Northern Ireland")).toBe("GB-NIR");
		expect(nationalityCode("Great Britain")).toBe("GB");
		expect(nationalityCode("Czechia")).toBe("CZ");
		expect(nationalityCode("Czech Republic")).toBe("CZ");
		expect(nationalityCode("Kosovo")).toBe("XK");
	});

	it("returns null for null and unknown names (also inherited keys)", () => {
		expect(nationalityCode(null)).toBeNull();
		expect(nationalityCode("Atlantis")).toBeNull();
		expect(nationalityCode("toString")).toBeNull();
	});
});

describe("flagEmoji", () => {
	it("builds regional indicators for two-letter codes", () => {
		expect(flagEmoji("PL")).toBe("\u{1F1F5}\u{1F1F1}");
		expect(flagEmoji("ES")).toBe("\u{1F1EA}\u{1F1F8}");
	});

	it("builds tag sequences for England, Scotland and Wales", () => {
		expect(flagEmoji("GB-ENG")).toBe(
			"\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
		);
		expect(flagEmoji("GB-SCT")).toBe(
			"\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}",
		);
		expect(flagEmoji("GB-WLS")).toBe(
			"\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}",
		);
	});

	it("has no flag for Northern Ireland, null and unknown codes", () => {
		expect(flagEmoji("GB-NIR")).toBeNull();
		expect(flagEmoji(null)).toBeNull();
		expect(flagEmoji("XYZ")).toBeNull();
		expect(flagEmoji("pl")).toBeNull();
	});
});

describe("nationalityLabel", () => {
	const subregions = { "GB-ENG": "Anglia", "GB-NIR": "Irlandia Północna" };

	it("localizes two-letter codes", () => {
		expect(nationalityLabel("PL", "en", {})).toBe("Poland");
		expect(nationalityLabel("PL", "pl", {})).toBe("Polska");
	});

	it("takes GB subregions from the passed names without throwing", () => {
		expect(nationalityLabel("GB-ENG", "pl", subregions)).toBe("Anglia");
		expect(nationalityLabel("GB-ENG", "en", { "GB-ENG": "England" })).toBe(
			"England",
		);
		expect(nationalityLabel("GB-NIR", "pl", subregions)).toBe(
			"Irlandia Północna",
		);
	});

	it("returns null for null, unknown subregions", () => {
		expect(nationalityLabel(null, "pl", subregions)).toBeNull();
		expect(nationalityLabel("GB-WLS", "pl", subregions)).toBeNull();
		expect(nationalityLabel("toString", "pl", {})).toBeNull();
	});
});

describe("the countries of the career leagues", () => {
	it("have a flag and a name in both languages", () => {
		for (const [locale, messages] of [
			["en", en],
			["pl", pl],
		] as const) {
			const names = CAREER_COUNTRIES.map((c) => {
				expect(hasFlag(nationalityCode(c)), c).toBe(true);
				return nationalityLabel(
					nationalityCode(c),
					locale,
					messages.player.nation,
				);
			});
			expect(names).toEqual(
				locale === "en"
					? CAREER_COUNTRIES
					: [
							"Anglia",
							"Hiszpania",
							"Włochy",
							"Niemcy",
							"Francja",
							"Holandia",
							"Portugalia",
						],
			);
		}
	});
});

describe("flagImage", () => {
	it("is a file of public/ for a subregion without an emoji only", () => {
		const image = flagImage("GB-NIR");
		expect(existsSync(`public${image}`)).toBe(true);
		for (const code of ["PL", "GB-ENG", "XYZ", null]) {
			expect(flagImage(code)).toBeNull();
		}
	});

	it("gives Northern Ireland a flag, an unknown code none", () => {
		expect(["GB-NIR", "GB-WLS", "PL"].every(hasFlag)).toBe(true);
		expect(hasFlag("XYZ")).toBe(false);
		expect(hasFlag(null)).toBe(false);
	});
});

describe("withNationality", () => {
	const option = (nationality: string | null) => {
		const code = nationalityCode(nationality);
		const flag = flagEmoji(code);
		const label =
			nationalityLabel(code, "pl", { "GB-NIR": "Irlandia Północna" }) ??
			nationality;
		return withNationality("J. Kowalski", flag, flag ? null : label);
	};

	it("puts the flag after the name", () => {
		expect(option("Poland")).toBe("J. Kowalski \u{1F1F5}\u{1F1F1}");
	});

	it("names the country without a flag, also one outside the map", () => {
		expect(option("Northern Ireland")).toBe("J. Kowalski (Irlandia Północna)");
		expect(option("Atlantis")).toBe("J. Kowalski (Atlantis)");
	});

	it("leaves the name alone without a nationality", () => {
		expect(option(null)).toBe("J. Kowalski");
	});
});
