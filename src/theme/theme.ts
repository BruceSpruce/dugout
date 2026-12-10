// Pure theme helpers: no Next.js or React imports, so they can be unit-tested.

export const THEME_CHOICES = ["light", "dark", "system"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];
export type ResolvedTheme = "light" | "dark";
export const THEME_STORAGE_KEY = "dugout-theme";
export const DEFAULT_THEME_CHOICE: ThemeChoice = "system";

export function isThemeChoice(value: unknown): value is ThemeChoice {
	return (
		typeof value === "string" &&
		(THEME_CHOICES as readonly string[]).includes(value)
	);
}

export function resolveTheme(
	choice: ThemeChoice,
	prefersDark: boolean,
): ResolvedTheme {
	if (choice === "system") return prefersDark ? "dark" : "light";
	return choice;
}

export function applyTheme(
	root: {
		dataset: Record<string, string | undefined>;
		style: { colorScheme: string };
	},
	theme: ResolvedTheme,
): void {
	root.dataset.theme = theme;
	root.style.colorScheme = theme;
}

/**
 * Blocking inline script for <head>: sets data-theme on <html> before the first paint. It is a
 * self-contained IIFE over the globals `document`, `localStorage` and `matchMedia`; any failure
 * (blocked storage, no matchMedia) falls back to the system choice / light.
 */
export const themeInitScript = `(function(){var c=${JSON.stringify(DEFAULT_THEME_CHOICE)};try{var v=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});if(${THEME_CHOICES.map((t) => `v===${JSON.stringify(t)}`).join("||")})c=v}catch(e){}var d=false;try{d=matchMedia("(prefers-color-scheme: dark)").matches}catch(e){}var t=c==="system"?(d?"dark":"light"):c;var r=document.documentElement;r.dataset.theme=t;r.style.colorScheme=t})();`;
