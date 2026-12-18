"use client";

// Speaker buttons next to a club name: the browser speaks the name in English (Web Speech API, voices
// of the system) and, when the club's country has another language, in that one too. Clubs with a
// bundled recording of their national name (the Welsh ones) play it, so no system voice is needed;
// the system voice is the fallback when the file cannot be played.

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import {
	type ClubSpeaker,
	clubSpeakers,
	parseSpeakersSetting,
	SPEAKERS_CHANGE_EVENT,
	SPEAKERS_STORAGE_KEY,
	speakerEnabled,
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

// The recording that plays now, shared by every row's instance so one click stops the previous one.
let current: HTMLAudioElement | null = null;

function stopAll() {
	const old = current;
	// Cleared first: the rejected play() of the paused audio must not start the fallback voice.
	current = null;
	old?.pause();
	window.speechSynthesis.cancel();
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

	function speakText(
		text: string,
		lang: string,
		voice: SpeechSynthesisVoice | null,
	) {
		const utterance = new SpeechSynthesisUtterance(text);
		utterance.lang = lang;
		if (voice) utterance.voice = voice;
		window.speechSynthesis.speak(utterance);
	}

	function play(s: ClubSpeaker<SpeechSynthesisVoice>) {
		stopAll();
		if (s.recording === null) {
			speakText(s.text, s.lang, s.voice);
			return;
		}
		const audio = new Audio(s.recording);
		current = audio;
		audio.addEventListener("ended", () => {
			if (current === audio) current = null;
		});
		audio.play().catch(() => {
			if (current !== audio) return;
			current = null;
			if (s.voice) speakText(s.text, s.lang, s.voice);
		});
	}

	return (
		<span className="inline-flex shrink-0 items-center gap-1">
			{clubSpeakers(name, country, voices).map((s) => {
				const language = languageName(s.lang, locale);
				const disabled = !speakerEnabled(s);
				const label = disabled
					? t("noVoice", { language })
					: s.text === name
						? t("say", { language })
						: t("sayName", { language, name: s.text });
				return (
					<button
						aria-label={label}
						className="border-border bg-surface text-foreground hover:bg-surface-muted text-2xs rounded border px-1 disabled:opacity-50"
						disabled={disabled}
						key={s.lang}
						onClick={() => play(s)}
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
