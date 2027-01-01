import { describe, expect, it } from "vitest";

import { shotsOrSaves } from "./player-stats";

const stats = (shots: number, saves: number) => ({ shots, saves });

describe("shotsOrSaves", () => {
	it("bramkarz na bramce: obrony, takze zero", () => {
		expect(
			shotsOrSaves({
				role: "GK",
				position: "Goalkeeper",
				stats: stats(0, 0),
			}),
		).toEqual({ kind: "saves", value: 0 });
	});

	it("zawodnik z pola: strzaly", () => {
		expect(
			shotsOrSaves({ role: "ST", position: "Attacker", stats: stats(3, 0) }),
		).toEqual({ kind: "shots", value: 3 });
		expect(
			shotsOrSaves({ role: null, position: "Attacker", stats: stats(2, 0) }),
		).toEqual({ kind: "shots", value: 2 });
	});

	it("zawodnik z pola na bramce: obrony, na boisku i po zejsciu", () => {
		expect(
			shotsOrSaves({ role: "GK", position: "Defender", stats: stats(1, 0) }),
		).toEqual({ kind: "saves", value: 0 });
		expect(
			shotsOrSaves({ role: null, position: "Defender", stats: stats(1, 2) }),
		).toEqual({ kind: "saves", value: 2 });
	});

	it("bramkarz po zejsciu: strzaly tylko gdy strzelal i nie bronil", () => {
		expect(
			shotsOrSaves({ role: null, position: "Goalkeeper", stats: stats(2, 0) }),
		).toEqual({ kind: "shots", value: 2 });
		expect(
			shotsOrSaves({ role: null, position: "Goalkeeper", stats: stats(0, 4) }),
		).toEqual({ kind: "saves", value: 4 });
		expect(
			shotsOrSaves({ role: null, position: "Goalkeeper", stats: stats(1, 4) }),
		).toEqual({ kind: "saves", value: 4 });
		expect(
			shotsOrSaves({ role: null, position: "Goalkeeper", stats: stats(0, 0) }),
		).toEqual({ kind: "saves", value: 0 });
	});

	it("rezerwowy bramkarz w polu: strzaly, z obrona na koncie obrony", () => {
		expect(
			shotsOrSaves({ role: "ST", position: "Goalkeeper", stats: stats(1, 0) }),
		).toEqual({ kind: "shots", value: 1 });
		expect(
			shotsOrSaves({ role: "ST", position: "Goalkeeper", stats: stats(1, 1) }),
		).toEqual({ kind: "saves", value: 1 });
	});
});
