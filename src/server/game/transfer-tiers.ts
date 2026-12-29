// The league filter of the transfer history and market. Apart from transfer-history.ts, which reads
// the database and so must stay out of client components.

/** League filter values: tiers 1-4 and the pool. */
export const TRANSFER_TIERS = [1, 2, 3, 4, 5] as const;
