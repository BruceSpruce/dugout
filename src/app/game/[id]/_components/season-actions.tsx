"use client";

// The buttons that move the game on without a live match: play a play-off stage or League Cup round
// the user's club is not in, and start the next season. Each call names the position the page shows, so a stale tab
// gets `roundMoved` instead of moving the game on. A button sends once and stays disabled until the
// page shows the new position (the parent remounts it with a `key` of that position).

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";

import { type ErrorKey, errorText } from "~/i18n/error-text";
import { api } from "~/trpc/react";

function OnceButton({
	label,
	send,
	fallback,
}: {
	label: string;
	send: () => Promise<unknown>;
	fallback: ErrorKey;
}) {
	const t = useTranslations();
	const router = useRouter();
	/** Blocks a second click before the disabled state is rendered. */
	const sending = useRef(false);
	const [sent, setSent] = useState(false);
	const [refreshing, startRefresh] = useTransition();
	const [error, setError] = useState<{ cause: unknown } | null>(null);

	const onClick = async () => {
		if (sending.current) return;
		sending.current = true;
		setSent(true);
		setError(null);
		try {
			await send();
			startRefresh(() => router.refresh());
		} catch (e) {
			setError({ cause: e });
			// The position may have moved (another tab): show it before the next try.
			startRefresh(() => router.refresh());
			sending.current = false;
			setSent(false);
		}
	};

	return (
		<div className="flex flex-col items-start gap-2">
			<button
				className="rounded bg-green-500 px-4 py-2 font-bold text-[#071a0e] hover:bg-green-400 disabled:opacity-50"
				disabled={sent || refreshing}
				onClick={() => void onClick()}
				type="button"
			>
				{label}
			</button>
			{error ? (
				<p className="text-red-300">{errorText(t, error.cause, fallback)}</p>
			) : null}
		</div>
	);
}

export function PlayStageButton({
	gameId,
	seasonNo,
	step,
	cup = false,
}: {
	gameId: number;
	seasonNo: number;
	step: number;
	/** A League Cup round: the button says so. */
	cup?: boolean;
}) {
	const t = useTranslations("round");
	const play = api.match.playStage.useMutation();
	return (
		<OnceButton
			fallback="playStageFailed"
			label={cup ? t("cup.playRound") : t("playoffs.playStage")}
			send={() => play.mutateAsync({ gameId, seasonNo, step })}
		/>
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
			send={() => start.mutateAsync({ gameId, seasonNo: nextSeasonNo - 1 })}
		/>
	);
}
