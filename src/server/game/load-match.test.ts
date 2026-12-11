import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { AppError, isAppError } from "~/server/app-error";
import type { DbOrTx } from "~/server/db/types";
import { lockGamePosition } from "./load-match";

type Row = { season_no: number; current_round: number };

/** A fake transaction whose execute returns `rows` and records the statements it got. */
function fakeTx(rows: Row[]) {
	const statements: SQL[] = [];
	const tx = {
		execute: async (q: SQL) => {
			statements.push(q);
			return rows;
		},
	} as unknown as DbOrTx;
	return { tx, statements };
}

const sqlOf = (q: SQL) => new PgDialect().sqlToQuery(q).sql;

async function codeOf(p: Promise<unknown>): Promise<string | null> {
	try {
		await p;
		return null;
	} catch (e) {
		expect(e).toBeInstanceOf(AppError);
		return isAppError(e, "roundMoved")
			? "roundMoved"
			: isAppError(e, "gameNotFound")
				? "gameNotFound"
				: "other";
	}
}

describe("lockGamePosition", () => {
	it("passes at the expected position with one locking select", async () => {
		const { tx, statements } = fakeTx([{ season_no: 2, current_round: 14 }]);
		await expect(
			lockGamePosition(tx, 7, { seasonNo: 2, round: 14 }),
		).resolves.toBeUndefined();
		expect(statements).toHaveLength(1);
		const [q] = statements;
		if (!q) throw new Error("no statement");
		const text = sqlOf(q);
		expect(text).toMatch(/from dugout_game where id = \$1 for update/);
	});

	it("throws roundMoved when the round moved", async () => {
		const { tx } = fakeTx([{ season_no: 2, current_round: 15 }]);
		expect(
			await codeOf(lockGamePosition(tx, 7, { seasonNo: 2, round: 14 })),
		).toBe("roundMoved");
	});

	it("throws roundMoved when the season moved", async () => {
		const { tx } = fakeTx([{ season_no: 3, current_round: 14 }]);
		expect(
			await codeOf(lockGamePosition(tx, 7, { seasonNo: 2, round: 14 })),
		).toBe("roundMoved");
	});

	it("throws gameNotFound without a game row", async () => {
		const { tx } = fakeTx([]);
		expect(
			await codeOf(lockGamePosition(tx, 7, { seasonNo: 2, round: 14 })),
		).toBe("gameNotFound");
	});
});
