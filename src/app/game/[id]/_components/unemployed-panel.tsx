"use client";

// The round screen of a coach without a club and without offers: the season plays on idle, one
// position at a time or up to the next coach window.

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Panel } from "~/components/ui/panel";
import { errorText } from "~/i18n/error-text";
import { api } from "~/trpc/react";

export function UnemployedPanel({
	gameId,
	seasonNo,
	step,
}: {
	gameId: number;
	seasonNo: number;
	step: number;
}) {
	const t = useTranslations("offers");
	const te = useTranslations();
	const utils = api.useUtils();
	const idle = api.match.idleStep.useMutation();
	const skip = api.match.skipToWindow.useMutation();
	const sending = useRef(false);
	const [busy, setBusy] = useState(false);
	const [skipped, setSkipped] = useState<number | null>(null);
	const [error, setError] = useState<{ cause: unknown } | null>(null);

	const run = async (action: () => Promise<void>) => {
		if (sending.current) return;
		sending.current = true;
		setBusy(true);
		setError(null);
		setSkipped(null);
		try {
			await action();
		} catch (e) {
			setError({ cause: e });
		}
		await utils.game.roundScreen.invalidate().catch(() => undefined);
		void utils.game.inboxUnread.invalidate();
		sending.current = false;
		setBusy(false);
	};

	return (
		<Panel>
			<h2 className="mb-1 text-lg font-bold">{t("unemployedTitle")}</h2>
			<p className="mb-2 text-sm">{t("unemployedBody")}</p>
			<div className="flex flex-wrap gap-2">
				<Button
					disabled={busy}
					onClick={() =>
						void run(async () => {
							await idle.mutateAsync({ gameId, seasonNo, step });
						})
					}
				>
					{t("nextRound")}
				</Button>
				<Button
					disabled={busy}
					onClick={() =>
						void run(async () => {
							const r = await skip.mutateAsync({ gameId });
							setSkipped(r.steps);
						})
					}
					variant="secondary"
				>
					{t("skipToWindow")}
				</Button>
			</div>
			{skipped !== null ? (
				<p className="text-muted-foreground mt-2 text-sm">
					{t("skipped", { steps: skipped })}
				</p>
			) : null}
			{error ? (
				<p className="text-danger mt-2 text-sm" role="alert">
					{errorText(te, error.cause)}
				</p>
			) : null}
		</Panel>
	);
}
