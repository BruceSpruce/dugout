import { describe, expect, it } from "vitest";
import {
	clubSpeakers,
	parseSpeakersSetting,
	pickVoice,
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

describe("clubSpeakers", () => {
	const voices = [
		{ lang: "en-GB", name: "gb" },
		{ lang: "es-ES", name: "es" },
	];
	it("England has only English", () => {
		expect(clubSpeakers("England", voices)).toEqual([
			{ lang: "en-GB", voice: voices[0] },
		]);
	});
	it("Spain has English and Spanish", () => {
		expect(clubSpeakers("Spain", voices)).toEqual([
			{ lang: "en-GB", voice: voices[0] },
			{ lang: "es-ES", voice: voices[1] },
		]);
	});
	it("Wales has two speakers, the Welsh voice missing", () => {
		expect(clubSpeakers("Wales", voices)).toEqual([
			{ lang: "en-GB", voice: voices[0] },
			{ lang: "cy-GB", voice: null },
		]);
	});
	it("null country has only English", () => {
		expect(clubSpeakers(null, voices)).toHaveLength(1);
	});
	it("English without a voice keeps the lang", () => {
		expect(clubSpeakers(null, [])).toEqual([{ lang: "en-GB", voice: null }]);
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
