"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import {
	parseSoundSetting,
	SOUND_CHANGE_EVENT,
	SOUND_STORAGE_KEY,
	soundSettingValue,
} from "~/sound/sound";

export function SoundSwitcher() {
	const t = useTranslations("common");
	const [on, setOn] = useState<boolean | null>(null);

	useEffect(() => {
		let stored: string | null = null;
		try {
			stored = localStorage.getItem(SOUND_STORAGE_KEY);
		} catch {
			// blocked storage: keep the default
		}
		setOn(parseSoundSetting(stored));
	}, []);

	function toggle() {
		const next = !on;
		setOn(next);
		try {
			localStorage.setItem(SOUND_STORAGE_KEY, soundSettingValue(next));
		} catch {
			// ignore write errors
		}
		window.dispatchEvent(new Event(SOUND_CHANGE_EVENT));
	}

	const label = on === false ? t("soundOff") : t("soundOn");
	return (
		<button
			aria-label={label}
			aria-pressed={on === true}
			className="border-border bg-surface text-foreground hover:bg-surface-muted rounded-md border px-2 py-1 text-xs font-bold shadow"
			onClick={toggle}
			title={label}
			type="button"
		>
			{on === false ? "🔇" : "🔊"}
		</button>
	);
}
