// Which number the shots column of the match screen shows for a player. Pure module.
import type { Position } from "~/engine/attributes";
import type { Role } from "~/engine/tactics";

/**
 * Saves for the player in the goal slot, for a goalkeeper who has left the pitch (`role` null) and
 * for anybody with a save (an outfield player who stood in goal); shots for everybody else.
 */
export function shotsOrSaves({
	role,
	position,
	stats,
}: {
	role: Role | null;
	position: Position;
	stats: { shots: number; saves: number };
}): { kind: "shots" | "saves"; value: number } {
	const saves =
		role === "GK" ||
		(role === null && position === "Goalkeeper") ||
		stats.saves > 0;
	return saves
		? { kind: "saves", value: stats.saves }
		: { kind: "shots", value: stats.shots };
}
