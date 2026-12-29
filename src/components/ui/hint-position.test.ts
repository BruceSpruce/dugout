import { describe, expect, it } from "vitest";

import { hintPosition } from "./hint-position";

const bubble = { width: 200, height: 40 };
const label = (left: number, top: number) => ({
	left,
	top,
	bottom: top + 20,
	width: 40,
});

describe("hintPosition", () => {
	it("is centred above the label", () => {
		expect(hintPosition(label(300, 100), bubble, 1000)).toEqual({
			left: 220,
			top: 54,
		});
	});

	it("goes under the label at the top of the window", () => {
		expect(hintPosition(label(300, 30), bubble, 1000).top).toBe(56);
	});

	it("stays inside the window at both edges", () => {
		expect(hintPosition(label(0, 100), bubble, 390).left).toBe(8);
		expect(hintPosition(label(350, 100), bubble, 390).left).toBe(182);
	});
});
