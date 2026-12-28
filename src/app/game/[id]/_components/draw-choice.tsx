"use client";

// The draw of a cup round before its pairs are known: "See the draw" or "Skip the draw". Watching it
// to the last ball or skipping it saves that the user has seen it (game.markDrawSeen); only then do the
// screens tell the pairs. The refresh waits until the window is closed and the save is done, because
// it takes the choice off the screen. A window closed half way saves nothing.

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState, useTransition } from "react";
import { Button } from "~/components/ui/button";
import type { CupId } from "~/engine/world-calendar";
import { errorText } from "~/i18n/error-text";
import type { CupMatchView } from "~/server/game/round-screen";
import { api } from "~/trpc/react";
import { CupDrawLive } from "./cup-draw-live";

/** A drawn round for the draw window. */
export type Draw = { cup: CupId; round: number; matches: CupMatchView[] };

export type DrawWindow = {
	/** Opens the window; `pending` = the user has not seen this draw yet, so its end is saved. */
	watch: (draw: Draw, pending: boolean) => void;
	/** Saves a pending draw as seen without the window. */
	skip: (draw: Draw) => void;
	/** Saving or refreshing after it. */
	busy: boolean;
	/** The last failed save and its round. */
	error: { cup: CupId; round: number; cause: unknown } | null;
	/** The open window: render it outside anything that depends on the draw being pending. */
	element: ReactNode;
};

/** The draw window of a screen and the saving of the draws seen in it. */
export function useDrawWindow(gameId: number, userClubId: number): DrawWindow {
	const router = useRouter();
	const utils = api.useUtils();
	const mark = api.game.markDrawSeen.useMutation();
	const [open, setOpen] = useState<{ draw: Draw; pending: boolean } | null>(
		null,
	);
	/** The running or settled save, until the screens are refreshed; true = saved. */
	const save = useRef<Promise<boolean> | null>(null);
	const [saving, setSaving] = useState(false);
	const [refreshing, startRefresh] = useTransition();
	const [error, setError] = useState<DrawWindow["error"]>(null);

	const startSave = ({ cup, round }: Draw) => {
		if (save.current) return;
		setError(null);
		save.current = mark.mutateAsync({ gameId, cup, round }).then(
			() => true,
			(cause: unknown) => {
				setError({ cup, round, cause });
				return false;
			},
		);
	};

	/** Waits for a started save and shows the pairs; nothing without one (closed half way). */
	const settle = async () => {
		if (!save.current) return;
		setSaving(true);
		const saved = await save.current;
		if (saved) {
			await Promise.all([
				utils.game.roundScreen.invalidate(),
				utils.game.inbox.invalidate(),
				utils.game.inboxUnread.invalidate(),
			]).catch(() => undefined);
			startRefresh(() => router.refresh());
		}
		save.current = null;
		setSaving(false);
	};

	return {
		watch: (draw, pending) => {
			setError(null);
			setOpen({ draw, pending });
		},
		skip: (draw) => {
			startSave(draw);
			void settle();
		},
		busy: saving || refreshing,
		error,
		element: open ? (
			<CupDrawLive
				cup={open.draw.cup}
				matches={open.draw.matches}
				onClose={() => {
					setOpen(null);
					void settle();
				}}
				onDone={open.pending ? () => startSave(open.draw) : undefined}
				round={open.draw.round}
				userClubId={userClubId}
			/>
		) : null,
	};
}

/** The sentence and the two buttons of a pending draw; the window belongs to `drawWindow`. */
export function DrawPrompt({
	draw,
	drawWindow,
}: {
	draw: Draw;
	drawWindow: DrawWindow;
}) {
	const t = useTranslations("round.cup.draw");
	const te = useTranslations();
	const { busy } = drawWindow;
	// The window outlives the round on the round screen: only an error of this draw belongs here.
	const error =
		drawWindow.error?.cup === draw.cup && drawWindow.error.round === draw.round
			? drawWindow.error
			: null;
	return (
		<div className="text-foreground flex flex-col items-start gap-2 text-sm">
			<p>{t("pending")}</p>
			<div className="flex flex-wrap gap-2">
				<Button
					disabled={busy}
					onClick={() => drawWindow.watch(draw, true)}
					type="button"
				>
					{t("watch")}
				</Button>
				<Button
					disabled={busy}
					onClick={() => drawWindow.skip(draw)}
					type="button"
					variant="secondary"
				>
					{t("skipDraw")}
				</Button>
			</div>
			{error ? (
				<p className="text-danger" role="alert">
					{errorText(te, error.cause)}
				</p>
			) : null}
		</div>
	);
}

/** DrawPrompt with its own window, for a screen that is refreshed only by it. */
export function DrawChoice({
	gameId,
	userClubId,
	...draw
}: Draw & { gameId: number; userClubId: number }) {
	const drawWindow = useDrawWindow(gameId, userClubId);
	return (
		<>
			<DrawPrompt draw={draw} drawWindow={drawWindow} />
			{drawWindow.element}
		</>
	);
}
