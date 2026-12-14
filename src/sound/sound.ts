// Pure sound-preference helpers: no Next.js or React imports, so they can be unit-tested.

export const SOUND_STORAGE_KEY = "dugout-sound";
/** Window event fired after the setting changes, so open screens learn about it in the same tab. */
export const SOUND_CHANGE_EVENT = "dugout-sound-change";
export const DEFAULT_SOUND_ON = true;

export function parseSoundSetting(stored: string | null): boolean {
	if (stored === "on") return true;
	if (stored === "off") return false;
	return DEFAULT_SOUND_ON;
}

export function soundSettingValue(on: boolean): "on" | "off" {
	return on ? "on" : "off";
}
