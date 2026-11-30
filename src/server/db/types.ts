// Database types shared by the server layers. Type-only: importing it loads no db client and no env.

import type { Db, Tx } from "~/import/api-football/load";

/** The database or a transaction. */
export type DbOrTx = Db | Tx;
