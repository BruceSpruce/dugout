import { describe, expect, it } from "vitest";

import { SPLASH_STORAGE_KEY, splashInitScript } from "./splash";

describe("splashInitScript", () => {
	function session(throws?: "getItem" | "setItem") {
		const store = new Map<string, string>();
		const sessionStorage = {
			getItem(key: string) {
				if (throws === "getItem") throw new Error("blocked");
				return store.get(key) ?? null;
			},
			setItem(key: string, value: string) {
				if (throws === "setItem") throw new Error("full");
				store.set(key, value);
			},
		};
		/** One page load; returns data-splash of the fresh <html>. */
		const load = (pathname: string): string | undefined => {
			const root = { dataset: {} as Record<string, string | undefined> };
			new Function("document", "location", "sessionStorage", splashInitScript)(
				{ documentElement: root },
				{ pathname },
				sessionStorage,
			);
			return root.dataset.splash;
		};
		return { load, store };
	}

	it("shows the splash on the first load of /", () => {
		const { load, store } = session();
		expect(load("/")).toBe("on");
		expect(store.has(SPLASH_STORAGE_KEY)).toBe(true);
	});

	it("shows none on the second load", () => {
		const { load } = session();
		load("/");
		expect(load("/")).toBeUndefined();
	});

	it("shows none after a session that started elsewhere", () => {
		const { load } = session();
		expect(load("/dane")).toBeUndefined();
		expect(load("/")).toBeUndefined();
	});

	it("shows none when storage throws", () => {
		expect(session("getItem").load("/")).toBeUndefined();
		expect(session("setItem").load("/")).toBeUndefined();
	});
});
