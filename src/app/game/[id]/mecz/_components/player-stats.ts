// Which number the shots column of the match screen shows for a player. Pure module.
import type { Position } from "~/engine/attributes";
import type { Role } from "~/engine/tactics";

/**
 * Show saves for the player in goal and anybody with a save. After a goalkeeper
 * leaves the pitch, keep showing shots if he took any and made no saves.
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
		(role === null && position === "Goalkeeper" && stats.shots === 0) ||
		stats.saves > 0;
	return saves
		? { kind: "saves", value: stats.saves }
		: { kind: "shots", value: stats.shots };
}
