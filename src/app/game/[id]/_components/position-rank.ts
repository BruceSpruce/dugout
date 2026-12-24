// Sort key of a position column: goalkeepers first. Plain module.

import type { Position } from "~/engine/attributes";

export const POSITION_RANK: Record<Position, number> = {
	Goalkeeper: 0,
	Defender: 1,
	Midfielder: 2,
	Attacker: 3,
};
