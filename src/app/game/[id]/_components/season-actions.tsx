"use client";

// The buttons that move the game on without a live match: play a play-off stage or a cup round
// the user's club is not in, and start the next season. Each call names the position the page shows, so a stale tab
// gets `roundMoved` instead of moving the game on. A button sends once and stays disabled until the
// round screen query shows the new data (also after an error: the position may have moved in
// another tab); it is enabled again when `resetKey` (the position) changes, because the play-off
// positions keep the same button mounted. No page refresh: the dashboard reads the query.

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { type ErrorKey, errorText } from "~/i18n/error-text";
import type { OpenWindowView } from "~/server/game/user-transfers";
import { api } from "~/trpc/react";
import { TransferStartGate } from "./transfer-window";

function OnceButton({
	label,
	send,
	fallback,
	resetKey,
}: {
	label: string;
	send: () => Promise<unknown>;
	fallback: ErrorKey;
	/** The position the button acts on; a new value enables it again. */
	resetKey: string;
}) {
	const t = useTranslations();
	const utils = api.useUtils();
	/** Blocks a second click before the disabled state is rendered. */
	const sending = useRef(false);
	const [sent, setSent] = useState(false);
	const [error, setError] = useState<{ cause: unknown } | null>(null);

	// biome-ignore lint/correctness/useExhaustiveDependencies: resetKey is the trigger, not a value read.
	useEffect(() => {
		sending.current = false;
		setSent(false);
		setError(null);
	}, [resetKey]);

	const onClick = async () => {
		if (sending.current) return;
		sending.current = true;
		setSent(true);
		setError(null);
		try {
			await send();
		} catch (e) {
			setError({ cause: e });
		}
		// The new position (or the one another tab moved to) before the button is usable again.
		await utils.game.roundScreen.invalidate().catch(() => undefined);
		void utils.game.inboxUnread.invalidate();
		sending.current = false;
		setSent(false);
	};

	return (
		<div className="flex flex-wrap items-center gap-2">
			<Button disabled={sent} onClick={() => void onClick()}>
				{label}
			</Button>
			{error ? (
				<p className="text-danger text-sm" role="alert">
					{errorText(t, error.cause, fallback)}
				</p>
			) : null}
		</div>
	);
}

export function PlayStageButton({
	gameId,
	seasonNo,
	step,
	cup = false,
	transferWindow,
}: {
	gameId: number;
	seasonNo: number;
	step: number;
	/** A cup round (League Cup or FA Cup): the button says so. */
	cup?: boolean;
	/** Playing the stage closes an open transfer window, so it asks first. */
	transferWindow: OpenWindowView | null;
}) {
	const t = useTranslations("round");
	const play = api.match.playStage.useMutation();
	const position = `${seasonNo}-${step}`;
	return (
		<TransferStartGate
			gameId={gameId}
			// A new position asks again.
			key={position}
			label={cup ? t("cup.playRound") : t("playoffs.playStage")}
			open={transferWindow}
		>
			{(label) => (
				<OnceButton
					fallback="playStageFailed"
					label={label}
					resetKey={position}
					send={() => play.mutateAsync({ gameId, seasonNo, step })}
				/>
			)}
		</TransferStartGate>
	);
}

export function StartSeasonButton({
	gameId,
	nextSeasonNo,
}: {
	gameId: number;
	nextSeasonNo: number;
}) {
	const t = useTranslations("season");
	const start = api.game.startSeason.useMutation();
	return (
		<OnceButton
			fallback="startSeasonFailed"
			label={t("startNext", { season: nextSeasonNo })}
			resetKey={String(nextSeasonNo)}
			send={() => start.mutateAsync({ gameId, seasonNo: nextSeasonNo - 1 })}
		/>
	);
}
