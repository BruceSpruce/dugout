"use client";

// "See the draw" of one cup round on the cup screen: opens the draw window (a replay of the stored
// draw, as from the round screen).

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import type { CupId } from "~/engine/world-calendar";
import type { CupMatchView } from "~/server/game/round-screen";
import { isDrawnRound } from "../../_components/cup-draw";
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
	if (matches.length === 0 || !isDrawnRound(cup, round)) return null;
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
