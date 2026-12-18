import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	CLUB_COUNTRY,
	OPEN_LEAGUES,
	OPEN_SEASON,
} from "~/import/openfootball/leagues";
import {
	normalizeOpenSeason,
	type RawSeason,
} from "~/import/openfootball/normalize";
import {
	clubSpeakers,
	NATIONAL_RECORDINGS,
	nationalClubName,
	parseSpeakersSetting,
	pickVoice,
	speakerEnabled,
	speakersSettingValue,
	speechLanguage,
} from "./club-speech";

describe("speechLanguage", () => {
	it("maps the countries of the data", () => {
		expect(speechLanguage("England")).toBe("en-GB");
		expect(speechLanguage("Scotland")).toBe("en-GB");
		expect(speechLanguage("Northern Ireland")).toBe("en-GB");
		expect(speechLanguage("Wales")).toBe("cy-GB");
		expect(speechLanguage("Spain")).toBe("es-ES");
		expect(speechLanguage("Italy")).toBe("it-IT");
		expect(speechLanguage("Portugal")).toBe("pt-PT");
		expect(speechLanguage("France")).toBe("fr-FR");
		expect(speechLanguage("Netherlands")).toBe("nl-NL");
		expect(speechLanguage("Germany")).toBe("de-DE");
	});
	it("returns null for unknown or missing", () => {
		expect(speechLanguage("Atlantis")).toBeNull();
		expect(speechLanguage(null)).toBeNull();
	});
});

describe("pickVoice", () => {
	const gb = { lang: "en-GB", name: "gb" };
	const us = { lang: "en-US", name: "us" };
	const es = { lang: "es_MX", name: "mx" };
	it("prefers the exact tag", () => {
		expect(pickVoice([us, gb], "en-GB")).toBe(gb);
		expect(pickVoice([us, gb], "EN-gb")).toBe(gb);
	});
	it("accepts an underscore tag", () => {
		expect(pickVoice([{ lang: "en_GB" }], "en-GB")).toEqual({ lang: "en_GB" });
	});
	it("falls back to the primary language", () => {
		expect(pickVoice([us], "en-GB")).toBe(us);
		expect(pickVoice([es], "es-ES")).toBe(es);
	});
	it("returns null without a match", () => {
		expect(pickVoice([us], "de-DE")).toBeNull();
		expect(pickVoice([], "en-GB")).toBeNull();
	});
});

describe("nationalClubName", () => {
	it("gives the Welsh name and recording for every name variant", () => {
		const cardiff = {
			name: "Dinas Caerdydd",
			recording: "/sounds/clubs/caerdydd.mp3",
		};
		const swansea = {
			name: "Dinas Abertawe",
			recording: "/sounds/clubs/abertawe.mp3",
		};
		const wrexham = { name: "Wrecsam", recording: "/sounds/clubs/wrecsam.mp3" };
		const newport = {
			name: "Sir Casnewydd",
			recording: "/sounds/clubs/casnewydd.mp3",
		};
		expect(nationalClubName("Cardiff City FC", "Wales")).toEqual(cardiff);
		expect(nationalClubName("Cardiff", "Wales")).toEqual(cardiff);
		expect(nationalClubName("Swansea City AFC", "Wales")).toEqual(swansea);
		expect(nationalClubName("Swansea", "Wales")).toEqual(swansea);
		expect(nationalClubName("Wrexham AFC", "Wales")).toEqual(wrexham);
		expect(nationalClubName("Wrexham", "Wales")).toEqual(wrexham);
		expect(nationalClubName("Newport County", "Wales")).toEqual(newport);
		expect(nationalClubName("newport county", "Wales")).toEqual(newport);
	});
	it("is null outside Wales", () => {
		expect(nationalClubName("Newport County", "England")).toBeNull();
		expect(nationalClubName("Cardiff City FC", null)).toBeNull();
	});
	it("is null for an unknown Welsh club", () => {
		expect(nationalClubName("Merthyr Town", "Wales")).toBeNull();
	});
	it("covers every Welsh club of the openfootball data, with an existing file", () => {
		const names = new Set<string>();
		for (const l of OPEN_LEAGUES) {
			const raw = JSON.parse(
				readFileSync(
					join(process.cwd(), "data/openfootball/2024-25", `${l.code}.json`),
					"utf8",
				),
			) as RawSeason;
			for (const c of normalizeOpenSeason(raw, l, OPEN_SEASON).clubs) {
				if (CLUB_COUNTRY[c.sourceKey] === "Wales") names.add(c.name);
			}
		}
		expect(names.size).toBe(Object.keys(CLUB_COUNTRY).length);
		for (const name of names)
			expect(nationalClubName(name, "Wales"), name).not.toBeNull();
	});
	it("every recording exists under public/", () => {
		expect(NATIONAL_RECORDINGS).toHaveLength(4);
		for (const url of NATIONAL_RECORDINGS)
			expect(existsSync(join(process.cwd(), "public", url)), url).toBe(true);
	});
});

describe("clubSpeakers", () => {
	const voices = [
		{ lang: "en-GB", name: "gb" },
		{ lang: "es-ES", name: "es" },
	];
	it("England has only English", () => {
		expect(clubSpeakers("Arsenal", "England", voices)).toEqual([
			{ lang: "en-GB", voice: voices[0], text: "Arsenal", recording: null },
		]);
	});
	it("Spain has English and Spanish", () => {
		expect(clubSpeakers("Real Madrid", "Spain", voices)).toEqual([
			{ lang: "en-GB", voice: voices[0], text: "Real Madrid", recording: null },
			{ lang: "es-ES", voice: voices[1], text: "Real Madrid", recording: null },
		]);
	});
	it("Wales has two speakers, the Welsh voice missing, the recording present", () => {
		expect(clubSpeakers("Newport County", "Wales", voices)).toEqual([
			{
				lang: "en-GB",
				voice: voices[0],
				text: "Newport County",
				recording: null,
			},
			{
				lang: "cy-GB",
				voice: null,
				text: "Sir Casnewydd",
				recording: "/sounds/clubs/casnewydd.mp3",
			},
		]);
	});
	it("an unknown Welsh club speaks its table name without a recording", () => {
		expect(clubSpeakers("Merthyr Town", "Wales", voices)[1]).toEqual({
			lang: "cy-GB",
			voice: null,
			text: "Merthyr Town",
			recording: null,
		});
	});
	it("a club of another country is not Welsh by name", () => {
		expect(clubSpeakers("Newport County", "England", voices)).toHaveLength(1);
	});
	it("null country has only English", () => {
		expect(clubSpeakers("X", null, voices)).toHaveLength(1);
	});
	it("English without a voice keeps the lang", () => {
		expect(clubSpeakers("X", null, [])).toEqual([
			{ lang: "en-GB", voice: null, text: "X", recording: null },
		]);
	});
});

describe("speakerEnabled", () => {
	const enabled = (name: string, country: string, langs: string[]) =>
		clubSpeakers(
			name,
			country,
			langs.map((lang) => ({ lang })),
		).map(speakerEnabled);
	it("a recording needs no system voice", () => {
		expect(enabled("Wrexham", "Wales", [])).toEqual([true, true]);
	});
	it("a national speaker without a recording needs a voice", () => {
		expect(enabled("Real Madrid", "Spain", [])).toEqual([true, false]);
		expect(enabled("Real Madrid", "Spain", ["es-ES"])).toEqual([true, true]);
		expect(enabled("Merthyr Town", "Wales", [])).toEqual([true, false]);
	});
});

describe("speakers setting", () => {
	it("is on by default and off only for the stored 'off'", () => {
		expect(parseSpeakersSetting(null)).toBe(true);
		expect(parseSpeakersSetting("on")).toBe(true);
		expect(parseSpeakersSetting("garbage")).toBe(true);
		expect(parseSpeakersSetting("off")).toBe(false);
	});

	it("round-trips through the stored value", () => {
		expect(parseSpeakersSetting(speakersSettingValue(false))).toBe(false);
		expect(parseSpeakersSetting(speakersSettingValue(true))).toBe(true);
	});
});
