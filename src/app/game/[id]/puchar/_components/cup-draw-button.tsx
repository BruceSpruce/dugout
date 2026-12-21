"use client";

// "Watch the draw" of one past cup round: opens the live draw overlay on demand (a replay; it does
// not touch the seen key that the round screen uses for the automatic draw).

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import type { CupId } from "~/engine/world-calendar";
import type { CupMatchView } from "~/server/game/round-screen";
import { CupDrawLive } from "../../_components/cup-draw-live";

export function CupDrawButton({
	cup,
	round,
	matches,
	userClubId,
}: {
	cup: CupId;
	round: number;
	matches: CupMatchView[];
	userClubId: number;
}) {
	const t = useTranslations("round.cup.draw");
	const [open, setOpen] = useState(false);
	if (matches.length === 0) return null;
	return (
		<>
			<Button onClick={() => setOpen(true)} size="sm" variant="secondary">
				{t("watch")}
			</Button>
			{open ? (
				<CupDrawLive
					cup={cup}
					matches={matches}
					onClose={() => setOpen(false)}
					round={round}
					userClubId={userClubId}
				/>
			) : null}
		</>
	);
}
