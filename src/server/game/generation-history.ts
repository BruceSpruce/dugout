// The generations of a career for the club and player dashboards (FR-042): the ledger
// dugout_game_generation with names. The raw potential stays here, only its stars leave the server.

import { sql } from "drizzle-orm";

import type { Position } from "~/engine/attributes";
import type { Db } from "~/import/api-football/load";
import { prospectStars } from "./generations";

export type GenerationRow = {
	/** The season that started: his first in the game, or the first without him. */
	seasonNo: number;
	kind: "joined" | "retired";
	playerId: number;
	playerName: string;
	position: Position;
	/** The club he joined, or the one he left. */
	clubId: number;
	clubName: string;
	/** Age and overall as they were in that summer. */
	age: number;
	overall: number;
	/** Stars he joined with (prospectStars); null for a retirement. */
	potentialStars: number | null;
};

/** The rows of a season split by kind, each by overall descending, then name. */
export function clubGenerations(rows: readonly GenerationRow[]): {
	joined: GenerationRow[];
	retired: GenerationRow[];
} {
	const sorted = [...rows].sort(
		(a, b) => b.overall - a.overall || a.playerName.localeCompare(b.playerName),
	);
	return {
		joined: sorted.filter((r) => r.kind === "joined"),
		retired: sorted.filter((r) => r.kind === "retired"),
	};
}

/** The ledger rows of a club in a season, or of a player (one query). */
export async function loadGenerations(
	db: Db,
	gameId: number,
	filter: { clubId: number; seasonNo: number } | { playerId: number },
): Promise<GenerationRow[]> {
	const where =
		"playerId" in filter
			? sql`l.player_id = ${filter.playerId}`
			: sql`l.season_no = ${filter.seasonNo} and l.club_id = ${filter.clubId}`;
	const rows = await db.execute<{
		season_no: number;
		kind: "joined" | "retired";
		player_id: number;
		player_name: string;
		position: Position;
		club_id: number;
		club_name: string;
		age: number;
		overall: number;
		potential: number | null;
	}>(
		sql`select l.season_no, l.kind, l.player_id, p.name as player_name, a.position,
				l.club_id, c.name as club_name, l.age, l.overall, l.potential
			from dugout_game_generation l
			join dugout_player p on p.id = l.player_id
			join dugout_game_player_attributes a
				on a.game_id = l.game_id and a.player_id = l.player_id
			join dugout_club c on c.id = l.club_id
			where l.game_id = ${gameId} and ${where}`,
	);
	return rows.map((r) => {
		const overall = Number(r.overall);
		return {
			seasonNo: r.season_no,
			kind: r.kind,
			playerId: r.player_id,
			playerName: r.player_name,
			position: r.position,
			clubId: r.club_id,
			clubName: r.club_name,
			age: r.age,
			overall,
			potentialStars:
				r.kind === "joined"
					? prospectStars(
							{
								potential: r.potential === null ? null : Number(r.potential),
								overall,
							},
							r.age,
						)
					: null,
		};
	});
}
