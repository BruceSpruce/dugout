"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import {
	applyTheme,
	DEFAULT_THEME_CHOICE,
	isThemeChoice,
	resolveTheme,
	THEME_CHOICES,
	THEME_STORAGE_KEY,
	type ThemeChoice,
} from "~/theme/theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";

const SYMBOL: Record<ThemeChoice, string> = {
	light: "☀",
	dark: "☾",
	system: "◐",
};

const LABEL_KEY = {
	light: "themeLight",
	dark: "themeDark",
	system: "themeSystem",
} as const;

export function ThemeSwitcher() {
	const t = useTranslations("common");
	const [choice, setChoice] = useState<ThemeChoice | null>(null);

	useEffect(() => {
		let stored: string | null = null;
		try {
			stored = localStorage.getItem(THEME_STORAGE_KEY);
		} catch {
			// blocked storage: keep the default
		}
		setChoice(isThemeChoice(stored) ? stored : DEFAULT_THEME_CHOICE);
	}, []);

	useEffect(() => {
		if (choice !== "system") return;
		const media = matchMedia(DARK_QUERY);
		const onChange = () =>
			applyTheme(
				document.documentElement,
				resolveTheme("system", media.matches),
			);
		media.addEventListener("change", onChange);
		return () => media.removeEventListener("change", onChange);
	}, [choice]);

	function choose(next: ThemeChoice) {
		setChoice(next);
		try {
			localStorage.setItem(THEME_STORAGE_KEY, next);
		} catch {
			// ignore write errors
		}
		applyTheme(
			document.documentElement,
			resolveTheme(next, matchMedia(DARK_QUERY).matches),
		);
	}

	return (
		<fieldset
			aria-label={t("theme")}
			className="border-border bg-surface text-foreground flex overflow-hidden rounded-md border text-xs font-bold shadow"
		>
			{THEME_CHOICES.map((value) => {
				const active = value === choice;
				return (
					<button
						aria-label={t(LABEL_KEY[value])}
						aria-pressed={active}
						className={
							active
								? "bg-primary text-primary-foreground px-2 py-1"
								: "text-foreground hover:bg-surface-muted px-2 py-1"
						}
						key={value}
						onClick={() => choose(value)}
						title={t(LABEL_KEY[value])}
						type="button"
					>
						{SYMBOL[value]}
					</button>
				);
			})}
		</fieldset>
	);
}
