import { describe, expect, it } from "vitest";
import {
	DEFAULT_SOUND_ON,
	parseSoundSetting,
	SOUND_CHANGE_EVENT,
	SOUND_STORAGE_KEY,
	soundSettingValue,
} from "./sound";

describe("sound setting", () => {
	it("defaults to on", () => {
		expect(DEFAULT_SOUND_ON).toBe(true);
		expect(parseSoundSetting(null)).toBe(true);
	});

	it("reads on and off", () => {
		expect(parseSoundSetting("on")).toBe(true);
		expect(parseSoundSetting("off")).toBe(false);
	});

	it("falls back to the default on garbage", () => {
		expect(parseSoundSetting("")).toBe(true);
		expect(parseSoundSetting("maybe")).toBe(true);
		expect(parseSoundSetting("OFF")).toBe(true);
	});

	it("writes values that parse back", () => {
		expect(soundSettingValue(true)).toBe("on");
		expect(soundSettingValue(false)).toBe("off");
		expect(parseSoundSetting(soundSettingValue(false))).toBe(false);
		expect(parseSoundSetting(soundSettingValue(true))).toBe(true);
	});

	it("exposes the storage key and event name", () => {
		expect(SOUND_STORAGE_KEY).toBe("dugout-sound");
		expect(SOUND_CHANGE_EVENT).toBe("dugout-sound-change");
	});
});
