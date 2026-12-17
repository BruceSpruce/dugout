"use client";

// Speaker buttons next to a club name: the browser speaks the name in English and, when the club's
// country has another language, in that one too (Web Speech API, voices of the system).

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import {
	clubSpeakers,
	parseSpeakersSetting,
	SPEAKERS_CHANGE_EVENT,
	SPEAKERS_STORAGE_KEY,
	speakersSettingValue,
} from "~/i18n/club-speech";

/**
 * System voices; null before mounting or without the Web Speech API (nothing is rendered then,
 * so server and first client render agree).
 */
export function useSpeechVoices(): SpeechSynthesisVoice[] | null {
	const [voices, setVoices] = useState<SpeechSynthesisVoice[] | null>(null);
	useEffect(() => {
		if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
		const synth = window.speechSynthesis;
		const read = () => setVoices(synth.getVoices());
		read();
		synth.addEventListener("voiceschanged", read);
		return () => synth.removeEventListener("voiceschanged", read);
	}, []);
	return voices;
}

/**
 * Whether the speaker buttons are shown (localStorage, default on) and a setter that stores the
 * choice and tells the other open tables; true before mounting.
 */
export function useSpeakersSetting(): [boolean, (on: boolean) => void] {
	const [on, setOn] = useState(true);
	useEffect(() => {
		const read = () => {
			try {
				setOn(parseSpeakersSetting(localStorage.getItem(SPEAKERS_STORAGE_KEY)));
			} catch {
				// blocked storage: keep the default
			}
		};
		read();
		window.addEventListener(SPEAKERS_CHANGE_EVENT, read);
		return () => window.removeEventListener(SPEAKERS_CHANGE_EVENT, read);
	}, []);
	const set = (next: boolean) => {
		setOn(next);
		try {
			localStorage.setItem(SPEAKERS_STORAGE_KEY, speakersSettingValue(next));
		} catch {
			// ignore write errors
		}
		window.dispatchEvent(new Event(SPEAKERS_CHANGE_EVENT));
	};
	return [on, set];
}

function languageName(lang: string, locale: string): string {
	try {
		return (
			new Intl.DisplayNames([locale], { type: "language" }).of(lang) ?? lang
		);
	} catch {
		return lang;
	}
}

export function ClubSpeakers({
	name,
	country,
	voices,
}: {
	name: string;
	country: string | null;
	/** From `useSpeechVoices`, read once by the table. */
	voices: readonly SpeechSynthesisVoice[] | null;
}) {
	const t = useTranslations("common.table.speech");
	const locale = useLocale();
	if (voices === null) return null;

	function speak(lang: string, voice: SpeechSynthesisVoice | null) {
		const synth = window.speechSynthesis;
		synth.cancel();
		const utterance = new SpeechSynthesisUtterance(name);
		utterance.lang = lang;
		if (voice) utterance.voice = voice;
		synth.speak(utterance);
	}

	return (
		<span className="inline-flex shrink-0 items-center gap-1">
			{clubSpeakers(country, voices).map((s, i) => {
				const language = languageName(s.lang, locale);
				// English is always enabled (speaks by `lang` alone); the national one needs a voice.
				const disabled = i > 0 && s.voice === null;
				const label = disabled
					? t("noVoice", { language })
					: t("say", { language });
				return (
					<button
						aria-label={label}
						className="border-border bg-surface text-foreground hover:bg-surface-muted text-2xs rounded border px-1 disabled:opacity-50"
						disabled={disabled}
						key={s.lang}
						onClick={() => speak(s.lang, s.voice)}
						title={label}
						type="button"
					>
						🔈{s.lang.split("-")[0]?.toUpperCase()}
					</button>
				);
			})}
		</span>
	);
}
