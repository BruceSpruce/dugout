"use client";

import { useEffect, useRef, useState } from "react";
import type { MatchViewKick } from "~/server/game/match-flow";
import {
	DEFAULT_SOUND_ON,
	parseSoundSetting,
	SOUND_CHANGE_EVENT,
	SOUND_STORAGE_KEY,
} from "~/sound/sound";
import type { RouterOutputs } from "~/trpc/react";
import {
	matchSoundCues,
	type SoundCue,
	type SoundState,
	whistleSchedule,
} from "./match-sounds";

type MatchView = NonNullable<RouterOutputs["match"]["view"]>;

const FILES = {
	whistle: "/sounds/whistle.ogg",
	goal: "/sounds/goal-roar.ogg",
	oh: "/sounds/crowd-oh.ogg",
	ambience: "/sounds/crowd-ambience.ogg",
} as const;
type SoundName = keyof typeof FILES;

const AMBIENCE_VOLUME = 0.15;

function readSoundOn(): boolean {
	try {
		return parseSoundSetting(localStorage.getItem(SOUND_STORAGE_KEY));
	} catch {
		return DEFAULT_SOUND_ON;
	}
}

function playClip(audio: HTMLAudioElement, volume: number) {
	audio.volume = volume;
	audio.currentTime = 0;
	audio.play().catch(() => {});
}

/**
 * Plays the match sounds the view changes call for (whistles, goal roar, "oh", crowd ambience).
 * Client only; the setting comes from the header switcher (localStorage plus a change event).
 */
export function useMatchSounds(
	view: MatchView | null,
	revealedKicks: MatchViewKick[],
	ended: boolean,
): void {
	// Read on the client at once, so a muted player gets no ambience burst before the first sync.
	const [soundOn, setSoundOn] = useState(() =>
		typeof window === "undefined" ? DEFAULT_SOUND_ON : readSoundOn(),
	);
	const soundOnRef = useRef(soundOn);
	soundOnRef.current = soundOn;
	const audioRef = useRef<Record<SoundName, HTMLAudioElement> | null>(null);
	const prevRef = useRef<SoundState | null>(null);
	const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
	// performance.now() time at which the next whistle series may start.
	const whistleFreeAtRef = useRef(0);

	function audios(): Record<SoundName, HTMLAudioElement> {
		if (!audioRef.current) {
			const make = (name: SoundName) => {
				const a = new Audio(FILES[name]);
				a.preload = "auto";
				return a;
			};
			const ambience = make("ambience");
			ambience.loop = true;
			audioRef.current = {
				whistle: make("whistle"),
				goal: make("goal"),
				oh: make("oh"),
				ambience,
			};
		}
		return audioRef.current;
	}

	useEffect(() => {
		const sync = () => setSoundOn(readSoundOn());
		sync();
		window.addEventListener(SOUND_CHANGE_EVENT, sync);
		window.addEventListener("storage", sync);
		return () => {
			window.removeEventListener(SOUND_CHANGE_EVENT, sync);
			window.removeEventListener("storage", sync);
		};
	}, []);

	const kickCount = revealedKicks.length;
	// biome-ignore lint/correctness/useExhaustiveDependencies: deps are the view and the number of revealed kicks on purpose (the array is rebuilt every render)
	useEffect(() => {
		if (!view) {
			prevRef.current = null;
			return;
		}
		const next: SoundState = {
			fixtureId: view.fixtureId,
			minute: view.minute,
			events: view.events,
			revealedKicks,
			neutral: view.neutral,
			userSide: view.userSide,
		};
		// Updated even when muted, so unmuting does not replay what was missed.
		const cues = matchSoundCues(prevRef.current, next);
		prevRef.current = next;
		if (!soundOnRef.current) return;
		const a = audios();
		// Autoplay may have blocked the ambience before the first click: retry on every new view.
		if (!ended && a.ambience.paused) {
			a.ambience.volume = AMBIENCE_VOLUME;
			a.ambience.play().catch(() => {});
		}
		if (cues.length === 0) return;
		const play = (cue: SoundCue) => {
			if (cue.sound === "whistle") {
				const schedule = whistleSchedule(
					performance.now(),
					whistleFreeAtRef.current,
					cue.repeat ?? 1,
				);
				whistleFreeAtRef.current = schedule.freeAt;
				for (const delay of schedule.delays) {
					if (delay <= 0) playClip(a.whistle, cue.volume);
					else {
						const timer = setTimeout(() => {
							timersRef.current = timersRef.current.filter((t) => t !== timer);
							if (soundOnRef.current) playClip(a.whistle, cue.volume);
						}, delay);
						timersRef.current.push(timer);
					}
				}
			} else {
				playClip(a[cue.sound], cue.volume);
			}
		};
		for (const cue of cues) play(cue);
	}, [view, kickCount]);

	const hasView = view !== null;
	// biome-ignore lint/correctness/useExhaustiveDependencies: audios() only touches a ref
	useEffect(() => {
		if (!soundOn && audioRef.current) {
			// Mute stops every clip at once, not only the ambience.
			for (const clip of Object.values(audioRef.current)) clip.pause();
		}
		if (!hasView || ended || !soundOn) {
			audioRef.current?.ambience.pause();
			return;
		}
		const ambience = audios().ambience;
		ambience.volume = AMBIENCE_VOLUME;
		ambience.play().catch(() => {});
		return () => ambience.pause();
	}, [hasView, ended, soundOn]);

	useEffect(
		() => () => {
			for (const t of timersRef.current) clearTimeout(t);
			timersRef.current = [];
			audioRef.current?.ambience.pause();
		},
		[],
	);
}
