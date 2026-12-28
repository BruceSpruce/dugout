// The nationality of players, for the lists that name them.

import { sql } from "drizzle-orm";

import type { DbOrTx } from "~/server/db/types";

/** Raw nationality name by player id, null when unknown. */
export async function loadNationalities(
	db: DbOrTx,
	playerIds: readonly number[],
): Promise<Map<number, string | null>> {
	if (playerIds.length === 0) return new Map();
	const rows = await db.execute<{ id: number; nationality: string | null }>(
		sql`select id, nationality from dugout_player
			where id = any(${`{${playerIds.join(",")}}`}::int[])`,
	);
	return new Map(rows.map((r) => [Number(r.id), r.nationality]));
}
