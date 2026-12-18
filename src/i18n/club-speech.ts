// Club name audio: club country -> speech language, voice choice from a list, speakers of a club.
// Pure module (no DOM): the browser voices are passed in by the caller.

const LANGUAGES: Record<string, string> = {
	England: "en-GB",
	Scotland: "en-GB",
	"Northern Ireland": "en-GB",
	Wales: "cy-GB",
	Spain: "es-ES",
	Italy: "it-IT",
	Portugal: "pt-PT",
	France: "fr-FR",
	Netherlands: "nl-NL",
	Germany: "de-DE",
};

export const ENGLISH_LANGUAGE = "en-GB";

/** BCP-47 tag of the club's national language; null for an unknown or missing country. */
export function speechLanguage(country: string | null): string | null {
	if (country === null) return null;
	return LANGUAGES[country] ?? null;
}

function normalize(tag: string): string {
	return tag.replace(/_/g, "-").toLowerCase();
}

function primary(tag: string): string {
	return normalize(tag).split("-")[0] ?? "";
}

/** The voice with the exact tag (case and `_`/`-` ignored), else one with the same primary language. */
export function pickVoice<V extends { lang: string }>(
	voices: readonly V[],
	lang: string,
): V | null {
	const wanted = normalize(lang);
	const exact = voices.find((v) => normalize(v.lang) === wanted);
	if (exact) return exact;
	const base = primary(lang);
	return voices.find((v) => primary(v.lang) === base) ?? null;
}

/** Welsh names of the Welsh clubs by the first word of the club name (lower case), with a bundled recording. */
const WELSH_CLUBS: Record<string, { name: string; recording: string }> = {
	cardiff: {
		name: "Dinas Caerdydd",
		recording: "/sounds/clubs/caerdydd.mp3",
	},
	swansea: {
		name: "Dinas Abertawe",
		recording: "/sounds/clubs/abertawe.mp3",
	},
	wrexham: { name: "Wrecsam", recording: "/sounds/clubs/wrecsam.mp3" },
	newport: {
		name: "Sir Casnewydd",
		recording: "/sounds/clubs/casnewydd.mp3",
	},
};

/** All bundled recordings of national club names (URLs under public/). */
export const NATIONAL_RECORDINGS: readonly string[] = Object.values(
	WELSH_CLUBS,
).map((c) => c.recording);

/**
 * The club's name in its national language and the bundled recording of it; only Welsh clubs
 * (country Wales, by the first word of the name), null otherwise.
 */
export function nationalClubName(
	name: string,
	country: string | null,
): { name: string; recording: string } | null {
	if (country !== "Wales") return null;
	const first = name.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
	return WELSH_CLUBS[first] ?? null;
}

export type ClubSpeaker<V> = {
	lang: string;
	voice: V | null;
	/** What is said (the table name, or the national name of a club that has one). */
	text: string;
	/** URL of a bundled recording of `text`, else null (the voice speaks). */
	recording: string | null;
};

/** English always first (says `name`); the national language second when it exists and is not English. */
export function clubSpeakers<V extends { lang: string }>(
	name: string,
	country: string | null,
	voices: readonly V[],
): ClubSpeaker<V>[] {
	const speakers: ClubSpeaker<V>[] = [
		{
			lang: ENGLISH_LANGUAGE,
			voice: pickVoice(voices, ENGLISH_LANGUAGE),
			text: name,
			recording: null,
		},
	];
	const national = speechLanguage(country);
	if (national !== null && primary(national) !== "en") {
		const club = nationalClubName(name, country);
		speakers.push({
			lang: national,
			voice: pickVoice(voices, national),
			text: club?.name ?? name,
			recording: club?.recording ?? null,
		});
	}
	return speakers;
}

/** English is always enabled (speaks by `lang` alone); a national speaker needs a recording or a voice. */
export function speakerEnabled(speaker: ClubSpeaker<unknown>): boolean {
	return (
		speaker.lang === ENGLISH_LANGUAGE ||
		speaker.recording !== null ||
		speaker.voice !== null
	);
}

/** localStorage key of the speaker-buttons setting next to club names (tables). */
export const SPEAKERS_STORAGE_KEY = "dugout-club-speakers";
/** Window event fired after the setting changes, so every open table follows in the same tab. */
export const SPEAKERS_CHANGE_EVENT = "dugout-club-speakers-change";

/** Stored value -> shown; anything but "off" shows the speakers (default on). */
export function parseSpeakersSetting(stored: string | null): boolean {
	return stored !== "off";
}

export function speakersSettingValue(on: boolean): "on" | "off" {
	return on ? "on" : "off";
}
